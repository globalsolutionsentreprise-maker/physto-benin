import type { Metadata } from "next"
import SECTORS_JSON from "./sectors.json"

type Sector = { slug: string; secteur: string; h1: string; lead: string; grid: string[]; fiches: unknown[]; order?: number; metaDesc?: string }
const SECTORS = SECTORS_JSON as unknown as Record<string, Sector>

export const metadata: Metadata = {
  title: "Lutte anti-nuisibles par secteur au Bénin (hôtel, restaurant, entrepôt, commerce) | Phyto Bénin",
  description: "Solutions anti-nuisibles adaptées à votre secteur au Bénin : hôtellerie, restauration, entrepôts et logistique, commerces et boutiques. Audit gratuit, techniciens agréés, certificat de conformité.",
  keywords: "désinsectisation hôtel Bénin, dératisation restaurant Cotonou, nuisibles entrepôt, désinsectisation commerce, hygiène professionnelle Bénin",
  alternates: { canonical: "https://www.phyto-benin.com/secteurs" },
  openGraph: {
    title: "Lutte anti-nuisibles par secteur au Bénin | Phyto Bénin",
    description: "Hôtellerie, restauration, entrepôts, commerces : des solutions adaptées à votre activité. Audit gratuit.",
    url: "https://www.phyto-benin.com/secteurs",
    siteName: "Phyto Bénin by GSE", locale: "fr_FR", type: "website",
    images: [{ url: "https://www.phyto-benin.com/opengraph-image", width: 1200, height: 630, alt: "Secteurs Phyto Bénin by GSE" }],
  },
}

export default function SecteursIndex() {
  const list = Object.values(SECTORS).sort((a, b) => (a.order || 9) - (b.order || 9))
  const schemaBreadcrumb = {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.phyto-benin.com" },
      { "@type": "ListItem", "position": 2, "name": "Secteurs", "item": "https://www.phyto-benin.com/secteurs" },
    ],
  }
  return (
    <main style={{ fontFamily: "system-ui, -apple-system, sans-serif" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaBreadcrumb) }} />
      <div style={{ backgroundColor: "#f7f7f5", padding: "12px 60px", borderBottom: "1px solid #eee" }}>
        <div style={{ maxWidth: "1200px", margin: "0 auto", fontSize: "12px", color: "#888", display: "flex", gap: "8px", alignItems: "center" }}>
          <a href="/" style={{ color: "#888", textDecoration: "none" }}>Accueil</a><span>›</span>
          <span style={{ color: "#0a2e1a", fontWeight: 600 }}>Secteurs</span>
        </div>
      </div>
      <section style={{ backgroundColor: "#0a2e1a", padding: "64px 60px" }}>
        <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
          <div style={{ fontSize: "11px", color: "#d4a920", fontWeight: 700, letterSpacing: "0.12em", marginBottom: "16px" }}>SOLUTIONS PAR SECTEUR</div>
          <h1 style={{ fontSize: "clamp(30px, 3.6vw, 48px)", fontWeight: 700, color: "#fff", lineHeight: 1.15, marginBottom: "18px", maxWidth: "760px" }}>Une lutte anti-nuisibles adaptée à votre activité</h1>
          <p style={{ fontSize: "16px", color: "rgba(255,255,255,0.65)", lineHeight: 1.85, maxWidth: "620px" }}>Chaque secteur a ses nuisibles et ses enjeux. Hôtellerie, restauration, entrepôts, commerces : découvrez les risques majeurs de votre métier et nos solutions pour les maîtriser.</p>
        </div>
      </section>
      <section style={{ backgroundColor: "#f7f7f5", padding: "56px 60px" }}>
        <div style={{ maxWidth: "1100px", margin: "0 auto", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "16px" }}>
          {list.map((s) => (
            <a key={s.slug} href={`/secteurs/${s.slug}`} style={{ display: "block", backgroundColor: "#fff", border: "1px solid #ececec", borderLeft: "4px solid #d4a920", padding: "28px", textDecoration: "none" }}>
              <div style={{ fontSize: "18px", fontWeight: 700, color: "#0a2e1a", marginBottom: "10px" }}>{s.secteur}</div>
              <p style={{ fontSize: "13px", color: "#666", lineHeight: 1.65, marginBottom: "16px" }}>{(s.metaDesc || s.lead).slice(0, 140)}…</p>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "16px" }}>
                {s.grid.map((g, i) => (<span key={i} style={{ fontSize: "11px", color: "#555", backgroundColor: "#f7f7f5", padding: "4px 10px", borderRadius: "20px" }}>{g}</span>))}
              </div>
              <span style={{ fontSize: "13px", color: "#0a2e1a", fontWeight: 700, borderBottom: "2px solid #d4a920", paddingBottom: "2px" }}>Voir le secteur →</span>
            </a>
          ))}
        </div>
      </section>
    </main>
  )
}
