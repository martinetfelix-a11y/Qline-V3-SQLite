const { Router } = require("express");
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const { prisma } = require("../prisma");
const { signToken } = require("../auth");

const authRouter = Router();

function toRoleLower(roleEnum) {
  return roleEnum === "MERCHANT" ? "merchant" : "user";
}

// POST /auth/signup
// body: { email, password, role: "user"|"merchant", commerceId? }
authRouter.post("/signup", async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(6),
    role: z.enum(["user", "merchant"]),
    commerceId: z.string().optional()
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "bad_request", details: parsed.error.flatten() });
  }

  try {
    const { email, password, role, commerceId } = parsed.data;

    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) return res.status(409).json({ error: "email_taken" });

    if (role === "merchant") {
      if (!commerceId) return res.status(400).json({ error: "invalid_commerceId" });
      const c = await prisma.commerce.findUnique({ where: { id: commerceId } });
      if (!c) return res.status(400).json({ error: "invalid_commerceId" });
    }

    const passHash = bcrypt.hashSync(password, 10);
    const user = await prisma.user.create({
      data: {
        email,
        passHash,
        role: role === "merchant" ? "MERCHANT" : "USER",
        commerceId: role === "merchant" ? commerceId : null
      }
    });

    const token = signToken({
      sub: user.id,
      email: user.email,
      role: toRoleLower(user.role),
      ...(user.role === "MERCHANT" ? { commerceId: user.commerceId } : {})
    });

    res.json({
      token,
      role: toRoleLower(user.role),
      email: user.email,
      commerceId: user.role === "MERCHANT" ? user.commerceId : null
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /auth/login
// body: { email, password }
authRouter.post("/login", async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(1)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "bad_request" });

  try {
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(401).json({ error: "invalid_credentials" });

    const ok = bcrypt.compareSync(password, user.passHash);
    if (!ok) return res.status(401).json({ error: "invalid_credentials" });

    const token = signToken({
      sub: user.id,
      email: user.email,
      role: toRoleLower(user.role),
      ...(user.role === "MERCHANT" ? { commerceId: user.commerceId } : {})
    });

    res.json({
      token,
      role: toRoleLower(user.role),
      email: user.email,
      commerceId: user.role === "MERCHANT" ? user.commerceId : null
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

module.exports = { authRouter };
