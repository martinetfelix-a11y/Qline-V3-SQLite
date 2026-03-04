const { Router } = require("express");
const { prisma } = require("../prisma");

const commercesRouter = Router();

// GET /commerces
commercesRouter.get("/", async (req, res) => {
  try {
    const commerces = await prisma.commerce.findMany({
      orderBy: { id: "asc" },
      select: { id: true, name: true, state: true, avgServiceSec: true }
    });
    res.json(commerces);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

module.exports = { commercesRouter };
