// Mock de @/lib/verify-admin. __TEST_ADMIN_OK === "0" simule un non-admin
// (lecture / commercial / anonyme) : verifyAdminWrite renvoie alors null,
// exactement comme la vraie garde refuserait ces rôles.
export async function verifyAdmin() {
  if (process.env.__TEST_ADMIN_OK === "0") return null;
  return { id: "admin-1", email: "admin@phyto-benin.com", acces_role: "admin" };
}
export async function verifyAdminWrite() {
  const u = await verifyAdmin();
  return u && u.acces_role === "admin" ? u : null;
}
