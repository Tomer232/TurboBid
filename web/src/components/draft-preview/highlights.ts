import type { CarCard } from "@/lib/api/types";

/** The model spec sheet listing-service sends on a car card (SpecHighlights). */
export interface SpecSheet {
  gearbox: "automatic" | "manual" | null;
  horsepower?: number | null;
  airbags?: number | null;
  /** Only the systems the model has: an absent code is unknown, never "without". */
  safety_systems?: string[];
  /** 065E: the model catalog's roof window; null when the catalog does not know. */
  sunroof?: boolean | null;
  /** 065E: the model catalog's drive; null when the catalog does not know. */
  drivetrain?: "four_wheel" | "two_wheel" | null;
}

export type HighlightTopic = "performance" | "equipment" | "safety" | "parking";

/** One feature bubble, named by the fact that proves it. */
export type Highlight =
  | { kind: "horsepower"; topic: "performance"; horsepower: number }
  | { kind: "four_wheel_drive" | "sunroof"; topic: "equipment" }
  /** Nearly every car has several airbags: the count comes after the systems that set a model apart. */
  | { kind: "airbags"; topic: "safety"; airbags: number }
  /** `code` names a system of listing-service's SAFETY_FLAGS. */
  | { kind: "system"; topic: "safety" | "parking"; code: string };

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

// Without an emphasis the card mixes topics: power, the drive and roof, the strongest safety
// systems, parking, then whatever is left.
const DEFAULT_ROUNDS: [HighlightTopic, number][] = [
  ["performance", 1],
  ["equipment", 2],
  ["safety", 2],
  ["parking", 1],
  ["safety", MOST_HIGHLIGHTS],
  ["equipment", MOST_HIGHLIGHTS],
  ["parking", MOST_HIGHLIGHTS],
];

export function specSheetOf(car: CarCard): SpecSheet | null {
  return (car.specs as SpecSheet | null | undefined) ?? null;
}

function systemHighlights(codes: Set<string>, rank: string[], topic: "safety" | "parking"): Highlight[] {
  return rank
    .filter((code) => codes.has(code) && !(COVERED_BY[code] && codes.has(COVERED_BY[code])))
    .map((code) => ({ kind: "system", topic, code }));
}

function equipmentHighlights(specs: SpecSheet): Highlight[] {
  const found: Highlight[] = [];
  if (specs.drivetrain === "four_wheel") found.push({ kind: "four_wheel_drive", topic: "equipment" });
  if (specs.sunroof === true) found.push({ kind: "sunroof", topic: "equipment" });
  return found;
}

/** Every highlight the evidence supports, by topic, strongest first. A value the card does not
 * know, or a code it cannot name, gives no bubble: nothing is guessed. */
export function highlightCandidates(specs: SpecSheet | null): Record<HighlightTopic, Highlight[]> {
  if (!specs) return { performance: [], equipment: [], safety: [], parking: [] };
  const codes = new Set(specs.safety_systems ?? []);
  return {
    performance: specs.horsepower ? [{ kind: "horsepower", topic: "performance", horsepower: specs.horsepower }] : [],
    equipment: equipmentHighlights(specs),
    safety: [
      ...systemHighlights(codes, SAFETY_RANK, "safety"),
      ...(specs.airbags ? [{ kind: "airbags", topic: "safety", airbags: specs.airbags } as const] : []),
    ],
    parking: systemHighlights(codes, PARKING_RANK, "parking"),
  };
}

// An emphasised topic leads, and still leaves room for what sets the model apart.
const MOST_EMPHASISED = 3;

/** Up to five distinct highlights. An emphasised topic goes first, in the order asked. */
export function pickHighlights(specs: SpecSheet | null, emphasis: HighlightTopic[] = []): Highlight[] {
  const candidates = highlightCandidates(specs);
  const rounds: [HighlightTopic, number][] = [
    ...emphasis.map((topic): [HighlightTopic, number] => [topic, MOST_EMPHASISED]),
    ...DEFAULT_ROUNDS,
  ];
  const picked: Highlight[] = [];
  for (const [topic, most] of rounds) {
    const fresh = candidates[topic].filter((highlight) => !picked.includes(highlight));
    picked.push(...fresh.slice(0, Math.min(most, MOST_HIGHLIGHTS - picked.length)));
  }
  return picked;
}
