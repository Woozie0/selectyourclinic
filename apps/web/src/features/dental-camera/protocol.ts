import type { DentalAngle } from "@syc/shared-types";

export type GuidedDentalAngle = Exclude<DentalAngle, "GENERAL">;

export interface DentalShotStep {
  angle: GuidedDentalAngle;
  stepNumber: number;
  title: string;
  shortLabel: string;
  instruction: string;
  framingHint: string;
  preferredFacing: "user" | "environment";
  /** Normalized ROI [x, y, width, height] in 0..1 coordinates matching the SVG overlay */
  roi: [number, number, number, number];
}

export const DENTAL_CAPTURE_STEPS: DentalShotStep[] = [
  {
    angle: "FRONT_SMILE",
    stepNumber: 1,
    title: "1. Front Smile",
    shortLabel: "Front Smile",
    instruction: "Smile facing forward, teeth clearly visible.",
    framingHint: "Center your face and smile inside the guide",
    preferredFacing: "user",
    roi: [0.24, 0.28, 0.52, 0.44],
  },
  {
    angle: "FRONT_BITE",
    stepNumber: 2,
    title: "2. Front Bite",
    shortLabel: "Front Bite",
    instruction: "Front intraoral view; teeth and bite clearly visible.",
    framingHint: "Align your center bite line with the midline",
    preferredFacing: "environment",
    roi: [0.16, 0.30, 0.68, 0.40],
  },
  {
    angle: "UPPER_ARCH",
    stepNumber: 3,
    title: "3. Upper Arch",
    shortLabel: "Upper Arch",
    instruction:
      "Show the inner upper arch clearly. Flip the phone to make it easier to take the photo.",
    framingHint: "Center your upper dental arch along the U-curve",
    preferredFacing: "user",
    roi: [0.20, 0.22, 0.60, 0.52],
  },
  {
    angle: "LOWER_ARCH",
    stepNumber: 4,
    title: "4. Lower Arch",
    shortLabel: "Lower Arch",
    instruction: "Show the inner lower arch clearly.",
    framingHint: "Center your lower dental arch along the curve",
    preferredFacing: "environment",
    roi: [0.20, 0.24, 0.60, 0.52],
  },
  {
    angle: "LEFT_SIDE",
    stepNumber: 5,
    title: "5. Left Side",
    shortLabel: "Left Side",
    instruction: "Show left-side teeth and bite clearly.",
    framingHint: "Retract cheek gently to show your left bite",
    preferredFacing: "environment",
    roi: [0.18, 0.30, 0.64, 0.40],
  },
  {
    angle: "RIGHT_SIDE",
    stepNumber: 6,
    title: "6. Right Side",
    shortLabel: "Right Side",
    instruction: "Show right-side teeth and bite clearly.",
    framingHint: "Retract cheek gently to show your right bite",
    preferredFacing: "environment",
    roi: [0.18, 0.30, 0.64, 0.40],
  },
];

export const CLINICAL_CAPTURE_RULES = [
  {
    id: "lighting",
    title: "Good Lighting",
    description: "Use natural, even lighting.",
  },
  {
    id: "retract",
    title: "Retract Lips",
    description: "Show all teeth in intraoral photos.",
  },
  {
    id: "nofilters",
    title: "No Filters",
    description: "Keep natural colors and details.",
  },
] as const;

export function getDentalAngleLabel(angle: DentalAngle): string {
  const found = DENTAL_CAPTURE_STEPS.find((s) => s.angle === angle);
  return found ? found.shortLabel : "General Record";
}
