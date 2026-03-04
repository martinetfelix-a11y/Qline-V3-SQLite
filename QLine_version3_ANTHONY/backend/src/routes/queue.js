const { Router } = require("express");
const crypto = require("crypto");
const { z } = require("zod");
const { prisma } = require("../prisma");
const { requireAuth, requireMerchantForCommerce } = require("../auth");

const queueRouter = Router();

function generateTicketId() {
  return "T" + crypto.randomBytes(3).toString("hex").toUpperCase();
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

// POST /queue/join { commerceId }
queueRouter.post("/join", requireAuth, async (req, res) => {
  const schema = z.object({ commerceId: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "bad_request" });

  try {
    if (req.user.role !== "user") return res.status(403).json({ error: "forbidden" });

    const { commerceId } = parsed.data;
    const commerce = await prisma.commerce.findUnique({ where: { id: commerceId } });
    if (!commerce) return res.status(404).json({ error: "unknown_commerce" });
    if (commerce.state !== "OUVERTE") return res.status(409).json({ error: "queue_not_open" });

    const userId = req.user.sub;

    // éviter doublon : 1 ticket EN_ATTENTE par user + commerce
    const existing = await prisma.ticket.findFirst({
      where: { commerceId, userId, status: "EN_ATTENTE" },
      orderBy: { joinedAt: "asc" }
    });

    let ticket = existing;
    let alreadyJoined = false;

    if (!ticket) {
      ticket = await prisma.ticket.create({
        data: { id: generateTicketId(), commerceId, userId, status: "EN_ATTENTE" }
      });

      await prisma.ticketEvent.create({
        data: { commerceId, type: "join", ticketId: ticket.id }
      });
    } else {
      alreadyJoined = true;
    }

    const ahead = await prisma.ticket.count({
      where: { commerceId, status: "EN_ATTENTE", joinedAt: { lt: ticket.joinedAt } }
    });

    const position = ahead + 1;
    const etaMin = Math.max(1, Math.round((position - 1) * (commerce.avgServiceSec / 60)));

    res.json({
      ticketId: ticket.id,
      position,
      eta: {
        minutes: etaMin,
        text: `≈ ${etaMin} minutes`
      },
      alreadyJoined
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /queue/leave { commerceId, ticketId? } -> status=ANNULE
queueRouter.post("/leave", requireAuth, async (req, res) => {
  const schema = z.object({ commerceId: z.string(), ticketId: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "bad_request" });

  try {
    if (req.user.role !== "user") return res.status(403).json({ error: "forbidden" });

    const { commerceId, ticketId } = parsed.data;
    const userId = req.user.sub;

    const ticket = ticketId
      ? await prisma.ticket.findUnique({ where: { id: ticketId } })
      : await prisma.ticket.findFirst({
          where: { commerceId, userId, status: "EN_ATTENTE" },
          orderBy: { joinedAt: "asc" }
        });

    if (!ticket || ticket.commerceId !== commerceId || ticket.userId !== userId || ticket.status !== "EN_ATTENTE") {
      return res.status(404).json({ error: "not_in_queue" });
    }

    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { status: "ANNULE", cancelledAt: new Date() }
    });

    await prisma.ticketEvent.create({
      data: { commerceId, type: "cancel", ticketId: ticket.id }
    });

    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /queue/next { commerceId, durationSec? } -> status=SERVI
queueRouter.post("/next", requireAuth, requireMerchantForCommerce, async (req, res) => {
  const schema = z.object({ commerceId: z.string(), durationSec: z.number().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "bad_request" });

  try {
    const { commerceId, durationSec } = parsed.data;

    const commerce = await prisma.commerce.findUnique({ where: { id: commerceId } });
    if (!commerce) return res.status(404).json({ error: "unknown_commerce" });
    if (commerce.state === "FERMEE") return res.status(409).json({ error: "queue_closed" });

    const next = await prisma.ticket.findFirst({
      where: { commerceId, status: "EN_ATTENTE" },
      orderBy: { joinedAt: "asc" }
    });

    if (!next) return res.status(404).json({ error: "empty_queue" });

    const dur = Number.isFinite(durationSec) ? Math.round(durationSec) : null;

    const updated = await prisma.ticket.update({
      where: { id: next.id },
      data: {
        status: "SERVI",
        servedAt: new Date(),
        durationSec: dur && dur > 0 ? dur : undefined
      }
    });

    await prisma.ticketEvent.create({ data: { commerceId, type: "served", ticketId: updated.id } });

    // EWMA simple sur avgServiceSec si durée fournie
    if (dur && dur > 0) {
      const alpha = 0.3;
      const newAvg = Math.round(alpha * dur + (1 - alpha) * commerce.avgServiceSec);
      await prisma.commerce.update({
        where: { id: commerceId },
        data: { avgServiceSec: clamp(newAvg, 60, 3600) }
      });
    }

    res.json({ ok: true, ticketId: updated.id });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /queue/open { commerceId }
queueRouter.post("/open", requireAuth, requireMerchantForCommerce, async (req, res) => {
  try {
    const { commerceId } = req.body || {};
    await prisma.commerce.update({ where: { id: commerceId }, data: { state: "OUVERTE" } });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /queue/pause { commerceId }
queueRouter.post("/pause", requireAuth, requireMerchantForCommerce, async (req, res) => {
  try {
    const { commerceId } = req.body || {};
    await prisma.commerce.update({ where: { id: commerceId }, data: { state: "PAUSE" } });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /queue/close { commerceId } -> cancel all waiting + state=FERMEE
queueRouter.post("/close", requireAuth, requireMerchantForCommerce, async (req, res) => {
  try {
    const { commerceId } = req.body || {};

    const waiting = await prisma.ticket.findMany({
      where: { commerceId, status: "EN_ATTENTE" },
      select: { id: true }
    });

    const now = new Date();
    await prisma.ticket.updateMany({
      where: { commerceId, status: "EN_ATTENTE" },
      data: { status: "ANNULE", cancelledAt: now }
    });

    if (waiting.length) {
      await prisma.ticketEvent.createMany({
        data: waiting.map((t) => ({
          commerceId,
          type: "cancel",
          ticketId: t.id,
          metaJson: JSON.stringify({ reason: "queue_closed" })
        }))
      });
    }

    await prisma.commerce.update({ where: { id: commerceId }, data: { state: "FERMEE" } });

    res.json({ ok: true, cancelled: waiting.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// GET /queue/state?commerceId=c1&ticketId=...
queueRouter.get("/state", requireAuth, async (req, res) => {
  try {
    const commerceId = req.query.commerceId;
    const ticketId = req.query.ticketId;
    if (!commerceId) return res.status(400).json({ error: "missing_commerceId" });

    const commerce = await prisma.commerce.findUnique({ where: { id: commerceId } });
    if (!commerce) return res.status(404).json({ error: "unknown_commerce" });

    const totalWaiting = await prisma.ticket.count({ where: { commerceId, status: "EN_ATTENTE" } });

    let ticket = null;

    if (req.user.role === "user") {
      const userId = req.user.sub;

      if (ticketId) {
        const t = await prisma.ticket.findUnique({ where: { id: ticketId } });
        if (t && t.userId === userId && t.commerceId === commerceId) ticket = t;
      }

      if (!ticket) {
        ticket = await prisma.ticket.findFirst({
          where: { commerceId, userId, status: "EN_ATTENTE" },
          orderBy: { joinedAt: "asc" }
        });
      }
    }

    let position = null;
    let etaMin = null;

    if (ticket && ticket.status === "EN_ATTENTE") {
      const ahead = await prisma.ticket.count({
        where: { commerceId, status: "EN_ATTENTE", joinedAt: { lt: ticket.joinedAt } }
      });
      position = ahead + 1;
      etaMin = Math.max(1, Math.round((position - 1) * (commerce.avgServiceSec / 60)));
    }

    // Preview queue for dashboard/debug (top 30)
    const previewQueue = await prisma.ticket.findMany({
      where: { commerceId, status: "EN_ATTENTE" },
      orderBy: { joinedAt: "asc" },
      take: 30,
      select: { id: true, joinedAt: true, status: true }
    });

    res.json({
      commerce: { id: commerce.id, name: commerce.name, state: commerce.state, avgServiceSec: commerce.avgServiceSec },
      totalWaiting,
      ticket: ticket
        ? { id: ticket.id, status: ticket.status, joinedAt: ticket.joinedAt }
        : null,
      position,
      eta: etaMin != null ? { minutes: etaMin, text: `≈ ${etaMin} minutes` } : null,
      previewQueue
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

module.exports = { queueRouter };
