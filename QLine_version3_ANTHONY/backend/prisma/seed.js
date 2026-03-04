const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

async function main() {
  // Commerces (IDs: c1, c2, c3)
  await prisma.commerce.upsert({
    where: { id: "c1" },
    update: {},
    create: { id: "c1", name: "Barbier Le Classique", state: "OUVERTE", avgServiceSec: 600 }
  });

  await prisma.commerce.upsert({
    where: { id: "c2" },
    update: {},
    create: { id: "c2", name: "Garage Centre-Ville", state: "OUVERTE", avgServiceSec: 900 }
  });

  await prisma.commerce.upsert({
    where: { id: "c3" },
    update: {},
    create: { id: "c3", name: "Café du Coin", state: "OUVERTE", avgServiceSec: 420 }
  });

  // Users
  const userHash = bcrypt.hashSync("user1234", 10);
  const merchantHash = bcrypt.hashSync("merchant123", 10);

  await prisma.user.upsert({
    where: { email: "user@qline.dev" },
    update: {},
    create: { email: "user@qline.dev", passHash: userHash, role: "USER" }
  });

  // 3 merchants (one per commerce) - matches your previous seed emails
  await prisma.user.upsert({
    where: { email: "c1@qline.dev" },
    update: {},
    create: { email: "c1@qline.dev", passHash: merchantHash, role: "MERCHANT", commerceId: "c1" }
  });

  await prisma.user.upsert({
    where: { email: "c2@qline.dev" },
    update: {},
    create: { email: "c2@qline.dev", passHash: merchantHash, role: "MERCHANT", commerceId: "c2" }
  });

  await prisma.user.upsert({
    where: { email: "c3@qline.dev" },
    update: {},
    create: { email: "c3@qline.dev", passHash: merchantHash, role: "MERCHANT", commerceId: "c3" }
  });
}

main()
  .then(() => console.log("Seed completed"))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
