import { notFound } from "next/navigation"
import type { Metadata } from "next"
import SECTORS_JSON from "../sectors.json"

type Fiche = { nom: string; risque: string; intro: string; dtitre: string; danger: string[]; reperer: string[]; mesures: string[] }
type Sector = {
  slug: string; secteur: string; h1: string; lead: string; grid: string[]; note: string
  fiches: Fiche[]; cta: string; offer_t: string; offer_s: string
  order?: number; metaTitle?: string; metaDesc?: string; mots?: string; services?: string[]
}
const SECTORS = SECTORS_JSON as unknown as Record<string, Sector>

const SERVICE_LABEL: Record<string, { t: string; ico: string }> = {
  "desinsectisation-cotonou": { t: "Désinsectisation", ico: "🪳" },
  "deratisation-benin": { t: "Dératisation", ico: "🐀" },
  "desinfection-locaux": { t: "Désinfection", ico: "🧴" },
  "anti-termites-benin": { t: "Anti-termites", ico: "🐜" },
  "anti-moustiques-cotonou": { t: "Anti-moustiques", ico: "🦟" },
  "punaises-de-lit-cotonou": { t: "Punaises de lit", ico: "🛏️" },
  "reptiles-serpents-benin": { t: "Reptiles et serpents", ico: "🐍" },
  "contrat-entretien-hygiene": { t: "Contrat d'entretien", ico: "📋" },
}

function riskColor(r: string): string {
  const k = r.toUpperCase()
  if (k.includes("CRIT")) return "#991b1b"
  if (k.includes("LEV")) return "#c2410c"
  if (k.includes("MOD")) return "#a16207"
  return "#555"
}

export async function generateStaticParams() {
  return Object.keys(SECTORS).map((slug) => ({ slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const s = SECTORS[slug]
  if (!s) return {}
  const url = `https://www.phyto-benin.com/secteurs/${slug}`
  return {
    title: s.metaTitle || `Lutte anti-nuisibles ${s.secteur} au Bénin | Phyto Bénin`,
    description: s.metaDesc || s.lead,
    keywords: s.mots,
    alternates: { canonical: url },
    openGraph: {
      title: s.metaTitle || s.secteur,
      description: s.metaDesc || s.lead,
      url,
      siteName: "Phyto Bénin by GSE",
      locale: "fr_FR",
      type: "website",
      images: [{ url: "https://www.phyto-benin.com/opengraph-image", width: 1200, height: 630, alt: s.metaTitle || s.secteur }],
    },
  }
}

export default async function SecteurPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const s = SECTORS[slug]
  if (!s) notFound()
  const url = `https://www.phyto-benin.com/secteurs/${slug}`

  const schemaService = {
    "@context": "https://schema.org", "@type": "Service",
    "name": `Lutte anti-nuisibles, ${s.secteur}`,
    "description": s.metaDesc || s.lead,
    "serviceType": "Désinsectisation, dératisation, désinfection",
    "provider": {
      "@type": "LocalBusiness", "name": "Phyto Bénin by GSE", "url": "https://www.phyto-benin.com",
      "telephone": "+2290153047950",
      "address": { "@type": "PostalAddress", "addressLocality": "Cotonou", "addressCountry": "BJ" },
    },
    "areaServed": { "@type": "Country", "name": "Bénin" }, "url": url,
  }
  const schemaBreadcrumb = {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.phyto-benin.com" },
      { "@type": "ListItem", "position": 2, "name": "Secteurs", "item": "https://www.phyto-benin.com/secteurs" },
      { "@type": "ListItem", "position": 3, "name": s.secteur, "item": url },
    ],
  }

  const others = Object.values(SECTORS).filter((x) => x.slug !== slug).sort((a, b) => (a.order || 9) - (b.order || 9))

  return (
    <main style={{ fontFamily: "system-ui, -apple-system, sans-serif" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaService) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schemaBreadcrumb) }} />

      {/* BREADCRUMB */}
      <div style={{ backgroundColor: "#f7f7f5", padding: "12px 60px", borderBottom: "1px solid #eee" }}>
        <div style={{ maxWidth: "1200px", margin: "0 auto", fontSize: "12px", color: "#888", display: "flex", gap: "8px", alignItems: "center" }}>
          <a href="/" style={{ color: "#888", textDecoration: "none" }}>Accueil</a><span>›</span>
          <a href="/secteurs" style={{ color: "#888", textDecoration: "none" }}>Secteurs</a><span>›</span>
          <span style={{ color: "#0a2e1a", fontWeight: 600 }}>{s.secteur}</span>
        </div>
      </div>

      {/* HERO */}
      <section style={{ backgroundColor: "#0a2e1a", padding: "72px 60px", position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", top: "-80px", right: "-80px", width: "320px", height: "320px", borderRadius: "50%", backgroundColor: "rgba(212,169,32,0.05)", pointerEvents: "none" }} />
        <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
          <div style={{ fontSize: "11px", color: "#d4a920", fontWeight: 700, letterSpacing: "0.12em", marginBottom: "16px" }}>LUTTE ANTI-NUISIBLES · {s.secteur.toUpperCase()}</div>
          <h1 style={{ fontSize: "clamp(30px, 3.6vw, 48px)", fontWeight: 700, color: "#fff", lineHeight: 1.15, letterSpacing: "-0.02em", marginBottom: "20px", maxWidth: "820px" }}>{s.h1}</h1>
          <p style={{ fontSize: "16px", color: "rgba(255,255,255,0.65)", lineHeight: 1.85, maxWidth: "640px", marginBottom: "32px" }}>{s.lead}</p>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <a href="/contact" style={{ backgroundColor: "#d4a920", color: "#0a2e1a", fontWeight: 700, fontSize: "14px", padding: "14px 28px", borderRadius: "6px", textDecoration: "none" }}>Audit gratuit</a>
            <a href="tel:+2290153047950" style={{ backgroundColor: "transparent", color: "#fff", fontWeight: 700, fontSize: "14px", padding: "14px 28px", borderRadius: "6px", textDecoration: "none", border: "1px solid rgba(255,255,255,0.3)" }}>Appeler 24h/24</a>
          </div>
          {/* grille nuisibles */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "32px" }}>
            {s.grid.map((g, i) => (
              <span key={i} style={{ backgroundColor: "rgba(255,255,255,0.08)", color: "#fff", fontSize: "12px", fontWeight: 600, padding: "8px 14px", borderRadius: "20px", border: "1px solid rgba(212,169,32,0.3)" }}>{g}</span>
            ))}
          </div>
        </div>
      </section>

      {/* FICHES NUISIBLES */}
      <section style={{ backgroundColor: "#f7f7f5", padding: "64px 60px" }}>
        <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
          <h2 style={{ fontSize: "26px", fontWeight: 700, color: "#0a0a0a", marginBottom: "8px" }}>Les {s.fiches.length} risques majeurs en {s.secteur.toLowerCase()}</h2>
          <p style={{ fontSize: "14px", color: "#666", marginBottom: "32px" }}>Les repérer tôt, appliquer les bons réflexes, et savoir quand faire appel à un professionnel.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            {s.fiches.map((f, i) => (
              <div key={i} style={{ backgroundColor: "#fff", border: "1px solid #ececec", borderLeft: `4px solid ${riskColor(f.risque)}`, padding: "28px 32px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "10px" }}>
                  <h3 style={{ fontSize: "20px", fontWeight: 700, color: "#0a2e1a", margin: 0 }}>{f.nom}</h3>
                  {f.risque && <span style={{ backgroundColor: riskColor(f.risque), color: "#fff", fontSize: "10px", fontWeight: 800, letterSpacing: "0.06em", padding: "4px 10px", borderRadius: "20px" }}>RISQUE {f.risque}</span>}
                </div>
                <p style={{ fontSize: "14px", color: "#555", lineHeight: 1.7, marginBottom: "20px" }}>{f.intro}</p>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "22px" }}>
                  {[
                    { t: f.dtitre || "Pourquoi c'est un danger", items: f.danger, c: riskColor(f.risque) },
                    { t: "Comment les repérer", items: f.reperer, c: "#0a2e1a" },
                    { t: "Mesures de prévention", items: f.mesures, c: "#1a6b38" },
                  ].filter((col) => col.items && col.items.length > 0).map((col, j) => (
                    <div key={j}>
                      <div style={{ fontSize: "11px", fontWeight: 800, color: col.c, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: "10px" }}>{col.t}</div>
                      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "7px" }}>
                        {col.items.map((it, k) => (
                          <li key={k} style={{ fontSize: "13px", color: "#444", lineHeight: 1.5, display: "flex", gap: "8px" }}>
                            <span style={{ color: col.c, fontWeight: 700, flexShrink: 0 }}>•</span>{it}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA + OFFRE */}
      <section style={{ backgroundColor: "#0a2e1a", padding: "56px 60px" }}>
        <div style={{ maxWidth: "900px", margin: "0 auto", textAlign: "center" }}>
          <p style={{ fontSize: "15px", color: "rgba(255,255,255,0.7)", lineHeight: 1.8, marginBottom: "28px" }}>{s.cta}</p>
          <div style={{ backgroundColor: "rgba(212,169,32,0.1)", border: "1px solid rgba(212,169,32,0.3)", borderRadius: "10px", padding: "32px" }}>
            <div style={{ fontSize: "22px", fontWeight: 700, color: "#d4a920", marginBottom: "8px" }}>{s.offer_t}</div>
            <p style={{ fontSize: "14px", color: "rgba(255,255,255,0.65)", lineHeight: 1.7, marginBottom: "24px" }}>{s.offer_s}</p>
            <a href="/contact" style={{ display: "inline-block", backgroundColor: "#d4a920", color: "#0a2e1a", fontWeight: 700, fontSize: "14px", padding: "14px 32px", borderRadius: "6px", textDecoration: "none" }}>Demander mon audit gratuit</a>
          </div>
        </div>
      </section>

      {/* SERVICES LIÉS */}
      {s.services && s.services.length > 0 && (
        <section style={{ backgroundColor: "#fff", padding: "56px 60px", borderTop: "1px solid #f0ede6" }}>
          <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
            <h2 style={{ fontSize: "20px", fontWeight: 700, color: "#0a0a0a", marginBottom: "20px" }}>Nos traitements pour ce secteur</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "8px" }}>
              {s.services.map((sv) => {
                const l = SERVICE_LABEL[sv]
                if (!l) return null
                return (
                  <a key={sv} href={`/services/${sv}`} style={{ display: "block", padding: "20px", backgroundColor: "#f7f7f5", textDecoration: "none", borderLeft: "3px solid #d4a920" }}>
                    <div style={{ fontSize: "20px", marginBottom: "8px" }}>{l.ico}</div>
                    <div style={{ fontSize: "13px", fontWeight: 700, color: "#0a2e1a" }}>{l.t}</div>
                  </a>
                )
              })}
            </div>
          </div>
        </section>
      )}

      {/* AUTRES SECTEURS */}
      <section style={{ backgroundColor: "#f7f7f5", padding: "48px 60px", borderTop: "1px solid #f0ede6" }}>
        <div style={{ maxWidth: "1100px", margin: "0 auto" }}>
          <h2 style={{ fontSize: "18px", fontWeight: 700, color: "#0a0a0a", marginBottom: "16px" }}>Autres secteurs</h2>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {others.map((o) => (
              <a key={o.slug} href={`/secteurs/${o.slug}`} style={{ padding: "12px 18px", backgroundColor: "#fff", textDecoration: "none", borderLeft: "3px solid #0a2e1a", fontSize: "13px", fontWeight: 600, color: "#0a2e1a" }}>{o.secteur}</a>
            ))}
            <a href="/services" style={{ padding: "12px 18px", backgroundColor: "#0a2e1a", textDecoration: "none", fontSize: "13px", fontWeight: 600, color: "#d4a920" }}>Tous nos services →</a>
          </div>
        </div>
      </section>
    </main>
  )
}
