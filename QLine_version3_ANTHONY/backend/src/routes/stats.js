const { Router } = require("express");
const { prisma } = require("../prisma");
const { requireAuth, requireMerchantForCommerce } = require("../auth");

const statsRouter = Router();

function dayRange(date = new Date()) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

// GET /stats/kpis?commerceId=c1
statsRouter.get("/kpis", requireAuth, requireMerchantForCommerce, async (req, res) => {
  try {
    const commerceId = req.query.commerceId;
    const { start, end } = dayRange(new Date());

    const [waitingNow, servedToday, cancelledToday] = await Promise.all([
      prisma.ticket.count({ where: { commerceId, status: "EN_ATTENTE" } }),
      prisma.ticket.count({ where: { commerceId, status: "SERVI", servedAt: { gte: start, lte: end } } }),
      prisma.ticket.count({ where: { commerceId, status: "ANNULE", cancelledAt: { gte: start, lte: end } } })
    ]);

    const durations = await prisma.ticket.findMany({
      where: {
        commerceId,
        status: "SERVI",
        servedAt: { gte: start, lte: end },
        durationSec: { not: null }
      },
      select: { durationSec: true }
    });

    const avgServiceSec = durations.length
      ? Math.round(durations.reduce((sum, r) => sum + r.durationSec, 0) / durations.length)
      : null;

    res.json({
      waitingNow,
      servedToday,
      cancelledToday,
      avgServiceSec,
      avgServiceMin: avgServiceSec ? Math.round(avgServiceSec / 60) : null
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// GET /stats/timeseries?commerceId=c1
// returns array[24] with join/served/cancel per hour
statsRouter.get("/timeseries", requireAuth, requireMerchantForCommerce, async (req, res) => {
  try {
    const commerceId = req.query.commerceId;
    const { start, end } = dayRange(new Date());

    const events = await prisma.ticketEvent.findMany({
      where: { commerceId, at: { gte: start, lte: end } },
      select: { type: true, at: true }
    });

    const buckets = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      join: 0,
      served: 0,
      cancel: 0
    }));

    for (const ev of events) {
      const h = new Date(ev.at).getHours();
      if (ev.type === "join") buckets[h].join++;
      else if (ev.type === "served") buckets[h].served++;
      else if (ev.type === "cancel") buckets[h].cancel++;
    }

    res.json(buckets);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// GET /stats/distribution?commerceId=c1
// Histogram (5-min bins) for last 7 days of served durations
statsRouter.get("/distribution", requireAuth, requireMerchantForCommerce, async (req, res) => {
  try {
    const commerceId = req.query.commerceId;

    const since = new Date();
    since.setDate(since.getDate() - 7);

    const rows = await prisma.ticket.findMany({
      where: {
        commerceId,
        status: "SERVI",
        servedAt: { gte: since },
        durationSec: { not: null }
      },
      select: { durationSec: true }
    });

    const values = rows.map((r) => r.durationSec).filter((v) => Number.isFinite(v));

    const bins = [];
    for (let m = 0; m < 60; m += 5) {
      bins.push({ label: `${m}-${m + 5}m`, count: 0 });
    }

    for (const sec of values) {
      const min = sec / 60;
      const idx = Math.min(bins.length - 1, Math.floor(min / 5));
      bins[idx].count++;
    }

    res.json({ sampleSize: values.length, bins });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

module.exports = { statsRouter };
