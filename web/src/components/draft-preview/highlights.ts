import type { CarCard } from "@/lib/api/types";

/** The model spec sheet listing-service sends on a car card (SpecHighlights). The web types
 * declare only gearbox and drive technology so far; these are the fields a highlight reads. */
export interface SpecSheet {
  gearbox: "automatic" | "manual" | null;
  horsepower?: number | null;
  airbags?: number | null;
  /** Only the systems the model has: an absent code is unknown, never "without". */
  safety_systems?: string[];
}

export type HighlightTopic = "safety" | "parking" | "equipment";

export const HIGHLIGHT_TOPICS: HighlightTopic[] = ["safety", "parking", "equipment"];

/** One feature bubble, named by the fact that proves it. */
export interface Highlight {
  /** The fact name listing-service stores it under, such as `safety.blind_spot_detection`. */
  fact: string;
  topic: HighlightTopic;
  /** Spec sheet values are true of the model, which the card must say, not of this one car. */
  scope: "model";
  /** The count behind a counted feature, such as the number of airbags. */
  count?: number;
}

export const MOST_HIGHLIGHTS = 5;

// What a buyer weighs most comes first; systems almost every car has come last.
const SAFETY_RANK = [
  "adaptive_cruise_control",
  "blind_spot_detection",
  "lane_keeping",
  "pedestrian_cyclist_emergency_braking",
  "forward_distance_monitoring",
  "traffic_sign_recognition",
  "automatic_high_beams",
  "lane_departure_warning",
  "pedestrian_detection",
  "motorcycle_detection",
  "stability_control",
  "brake_assist",
  "tyre_pressure_sensors",
  "automatic_headlights",
  "seat_belt_sensors",
  "abs",
];
const PARKING_RANK = ["reverse_camera", "reverse_auto_braking"];

// A system whose stronger form the model also has adds nothing a buyer would read as new.
const COVERED_BY: Record<string, string> = {
  lane_departure_warning: "lane_keeping",
  pedestrian_detection: "pedestrian_cyclist_emergency_braking",
};

// Without an emphasis the card mixes topics: the strongest safety systems, then parking, then
// equipment, then whatever is left.
const DEFAULT_ROUNDS: [HighlightTopic, number][] = [
  ["safety", 3],
  ["parking", 1],
  ["equipment", 1],
  ["safety", MOST_HIGHLIGHTS],
  ["parking", MOST_HIGHLIGHTS],
];

export function specSheetOf(car: CarCard): SpecSheet | null {
  return (car.specs as SpecSheet | null | undefined) ?? null;
}

function systemHighlights(codes: Set<string>, rank: string[], topic: HighlightTopic): Highlight[] {
  return rank
    .filter((code) => codes.has(code) && !(COVERED_BY[code] && codes.has(COVERED_BY[code])))
    .map((code) => ({ fact: `safety.${code}`, topic, scope: "model" }));
}

/** Every highlight the evidence supports, by topic, strongest first. Codes the card cannot name
 * are left out rather than guessed at. */
export function highlightCandidates(specs: SpecSheet | null): Record<HighlightTopic, Highlight[]> {
  const codes = new Set(specs?.safety_systems ?? []);
  const airbags = specs?.airbags ?? 0;
  return {
    safety: systemHighlights(codes, SAFETY_RANK, "safety"),
    parking: systemHighlights(codes, PARKING_RANK, "parking"),
    equipment: airbags > 0 ? [{ fact: "airbags", topic: "equipment", scope: "model", count: airbags }] : [],
  };
}

/** Up to five distinct highlights. An emphasised topic goes first, in the order asked. */
export function pickHighlights(specs: SpecSheet | null, emphasis: HighlightTopic[] = []): Highlight[] {
  const candidates = highlightCandidates(specs);
  const rounds: [HighlightTopic, number][] = [
    ...emphasis.map((topic): [HighlightTopic, number] => [topic, MOST_HIGHLIGHTS]),
    ...DEFAULT_ROUNDS,
  ];
  const picked: Highlight[] = [];
  for (const [topic, most] of rounds) {
    const fresh = candidates[topic].filter((highlight) => !picked.includes(highlight));
    picked.push(...fresh.slice(0, Math.min(most, MOST_HIGHLIGHTS - picked.length)));
  }
  return picked;
}
