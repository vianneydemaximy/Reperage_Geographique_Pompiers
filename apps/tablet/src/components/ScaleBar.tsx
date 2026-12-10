/** Repère d'échelle sur le plan : segments de 1 m (ou 5 m quand le plan est très dézoomé). */
import type { Scale } from "@reperage/plan-schema";

/** Largeur minimale lisible du repère, en pixels d'écran. */
const MIN_PX = 60;

export function ScaleBar({ pxPerMeter, scale }: { pxPerMeter: number; scale: Scale }) {
  const meters = [1, 2, 5, 10, 20, 50].find((m) => m * pxPerMeter >= MIN_PX) ?? 100;
  // Segments de 1 m tant qu'ils restent visibles.
  const parts = meters <= 10 && pxPerMeter >= 6 ? meters : 1;
  const estimated = scale.method === "provisional" || scale.uncertainty > 0.1;
  return (
    <div className="scale-bar" role="img" aria-label={`Échelle : ${meters} mètres`}>
      <div className="scale-ruler" style={{ width: meters * pxPerMeter }}>
        {Array.from({ length: parts }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <span>
        {meters} m{estimated ? " (estimé)" : ""}
      </span>
    </div>
  );
}
