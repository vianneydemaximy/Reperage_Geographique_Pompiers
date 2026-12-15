/**
 * Réglages du suivi des binômes (balises pied + ceinture + passerelle LoRa).
 *
 * C'est ici qu'on « axe » les balises sur le plan une première fois. Les
 * positions envoyées par le pied sont dans SON repère : origine = endroit où
 * le pied a été allumé (ou « engagé » dans l'app), cap 0° = direction dans
 * laquelle le pompier regardait à ce moment-là, cap croissant dans le sens
 * horaire (BNO055 en mode IMUPLUS, sans magnétomètre).
 *
 * Procédure d'axage (à faire une fois, montage toujours porté de la même
 * manière) :
 *   1. Ouvrir un plan dont l'entrée de secours est placée.
 *   2. Allumer le pied à l'entrée, tourné vers l'intérieur, puis « Engager ».
 *   3. Marcher tout droit 5 m puis tourner à droite. Les premiers pas fixent la direction
 *      de départ (`headingInitMinM`).
 *      - Le point part un peu de travers : jauge « Orientation » de la fiche du
 *        binôme (pendant l'intervention, propre à chaque pied).
 *      - Il part toujours dans le mauvais sens : ajuster `headingOffsetDeg`.
 *      - Le virage à droite s'affiche à gauche : passer `mirror` à true.
 *   4. Mesurer 10 m au sol, compter la distance affichée et corriger
 *      `distanceScale` (ex. 10 m réels pour 11,5 m affichés → 0.87).
 */
export const TRACKING_CONFIG = {
  // ------------------------------------------------------------------ Axage
  /**
   * Direction (en degrés, repère du plan, 0° = vers la droite de l'image,
   * sens horaire) qui correspond au cap 0° du pied. `null` = automatique :
   * de l'entrée de secours vers le centre du niveau (« on entre dans le
   * bâtiment »).
   */
  entryHeadingDeg: null as number | null,
  /**
   * Aligner la direction d'entrée sur les murs proches de l'entrée (grille du
   * bâtiment, à 90° près) : les entrées et couloirs sont presque toujours droits.
   */
  entryAlignToWalls: true,
  /** Rayon de recherche des murs autour de l'entrée (m) ; doublé si aucun mur. */
  entryWallRadiusM: 4,
  /** Correction ajoutée à la direction d'entrée (degrés, sens horaire). */
  headingOffsetDeg: 0,
  /**
   * Avec la passerelle, distance (m) marchée après l'engagement qui fixe la direction de
   * départ : ces premiers pas doivent aller dans le sens de la flèche.
   */
  headingInitMinM: 2,
  /** true si les virages s'affichent inversés (capteur monté à l'envers). */
  mirror: false,
  /** Facteur appliqué aux distances du pied (étalonnage de la longueur de pas). */
  distanceScale: 1,

  // ----------------------------------------------------------- Affichage
  /** Au-delà, un binôme est « sans nouvelles » (grisé). 6 trames LoRa manquées. */
  staleAfterMs: 6500,
  /** Durée de glissement du point entre deux positions (≈ période LoRa). */
  smoothingMs: 950,
  /** Dérive estimée de la navigation à l'estime (part de la distance parcourue). */
  driftRatio: 0.05,
  /** Rayon minimal du halo d'incertitude (m). */
  minUncertaintyM: 0.8,
  /** Distance minimale (m) pour déduire la direction du mouvement (sans cap). */
  headingFromMotionMinM: 0.8,
  /** Nombre maximal de points de trajet gardés par binôme. */
  maxTrailPoints: 600,
  /** Couleurs des trajets, attribuées dans l'ordre d'arrivée des binômes. */
  teamColors: ["#2563eb", "#9333ea", "#db2777", "#ca8a04", "#059669", "#ea580c"],
  /**
   * Utiliser l'étage envoyé par la balise. false tant que l'app n'a pas de plans
   * multi-étages automatiquement associés : le chef choisit l'étage à la main.
   */
  useBeaconFloor: false,
  /** Élévation relative (m) à partir de laquelle on signale « Montée d'1 étage ». */
  floorClimbThresholdM: 3,
  /** La batterie envoyée est fiable (le firmware actuel envoie toujours 100). */
  batteryMeasured: false,

  // ------------------------------------------- Recalage sur les murs du plan
  /**
   * Empêche le point de traverser un mur… dans la limite de la marge d'erreur
   * des mesures : si la mesure va au-delà du mur de plus que le halo
   * d'incertitude, on la croit et on note une ouverture non prévue par le
   * plan (plan obsolète ou mal analysé). Voir domain/mapMatching.ts.
   */
  wallSnapEnabled: true,
  /** Distance gardée entre le point et le mur quand il glisse le long (m). */
  wallMarginM: 0.3,
  /** Murs détectés retenus (confiance ≥) ; les murs vérifiés ou manuels le sont toujours. */
  minWallConfidence: 0.4,
  /**
   * Au-delà de cette incertitude d'échelle, pas de recalage : les mètres du pied
   * ne correspondent pas aux mètres du plan (échelle provisoire = 1, soit 100 %).
   */
  maxScaleUncertaintyForSnap: 0.3,
  /** Correction maximale minimale (m), même juste après un calage. */
  minSnapBudgetM: 1,
  /** Marge ajoutée autour d'une porte ou d'une issue pour la franchir (m). */
  doorMarginM: 0.3,
  /** Rayon d'une ouverture apprise : on la franchit ensuite librement (m). */
  learnedOpeningRadiusM: 1.2,

  // ------------------------------------------- Recalage du cap sur les murs
  /**
   * Le cap 0° du pied est celui de son allumage : il n'est pas exactement celui de
   * la flèche d'entrée. Sur une ligne droite le long d'un couloir, on tourne
   * l'orientation du binôme pour que sa marche suive l'axe des murs voisins
   * (jauge « Orientation » réglée automatiquement). Inactif si le recalage sur
   * les murs l'est (plan sans échelle étalonnée). Voir domain/headingAlign.ts.
   */
  wallHeadingAlign: true,
  /** Longueur minimale (m) d'une ligne droite pour en déduire le cap. */
  alignMinLegM: 6,
  /** Écart maximal (m) à la droite pour qu'un trajet compte comme « droit ». */
  alignMaxDevM: 0.6,
  /** Rayon de recherche des murs autour de la ligne droite (m). */
  alignWallRadiusM: 3,
  /** Correction maximale (degrés) : au-delà, on ne devine pas quel mur est suivi. */
  alignMaxCorrectionDeg: 20,
  /** Écart minimal (degrés) pour corriger : en dessous, c'est du bruit de pas. */
  alignDeadbandDeg: 3,

  // ------------------------------------------------------- Passerelle
  /** Débit du port série de la passerelle (passerelle.ino). */
  baudRate: 115200,
  /** Longueur de pas du firmware (`FOULEE` dans pied.ino), pour le test de données. */
  footStrideM: 1,

  // -------------------------------------------------------- Simulation
  /** Période d'émission simulée d'une ceinture (comme `PERIODE_LORA`). */
  simPeriodMs: 1000,
  /** Probabilité qu'une trame simulée soit perdue. */
  simLossRate: 0.06,
  /** Probabilité qu'une trame simulée arrive via un relais (1 saut). */
  simRelayRate: 0.25,
  /**
   * Simuler une trame contenant le cap du pied (`cap`). Le firmware actuel ne
   * l'envoie pas : l'app déduit alors la direction du déplacement.
   */
  simSendsHeading: false,
};

export type TrackingConfig = typeof TRACKING_CONFIG;
