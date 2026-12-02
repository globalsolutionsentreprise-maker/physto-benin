import type { Metadata } from "next"

// Canonical propre a l'accueil. Place dans un route group (home) et non au layout
// racine : sinon le canonical "/" serait herite par toutes les pages sans le leur
// (elles se declareraient comme etant l'accueil). metadataBase (layout racine)
// resout "/" vers https://www.phyto-benin.com/.
export const metadata: Metadata = {
  alternates: { canonical: "/" },
}

export default function HomeLayout({ children }: { children: React.ReactNode }) {
  return children
}
