export type ImageCrop = {
  x: number;
  y: number;
  width: 200;
  height: 200;
};

export type ImageOptionAsset = {
  id: string;
  kind: "crop" | "triangle";
  crop?: ImageCrop;
  points?: string;
};

export type ImageBankQuestion = {
  id: string;
  level: 1 | 2 | 3;
  targetPath: string;
  correctPieces: ImageOptionAsset[];
  distractors: ImageOptionAsset[];
  correctAnswerIds: string[];
  requiredSelections: 4;
};

const crops: ImageCrop[] = [
  { x: 0, y: 0, width: 200, height: 200 },
  { x: 200, y: 0, width: 200, height: 200 },
  { x: 0, y: 200, width: 200, height: 200 },
  { x: 200, y: 200, width: 200, height: 200 },
];

function targetPath(level: 1 | 2 | 3, index: number) {
  const a = (index * 11 + level * 7) % 34;
  const b = (index * 17 + level * 5) % 28;
  const c = (index * 7 + level * 13) % 24;

  if (level === 1) {
    return [
      `M ${112 + a} ${42 + c}`,
      `H ${257 + b}`,
      `V ${96 + c}`,
      `H ${329 + a / 3}`,
      `V ${165 + b}`,
      "H 373",
      `V ${252 + c}`,
      `H ${315 - b / 3}`,
      "V 330",
      `H ${205 + a / 2}`,
      "V 369",
      `H ${72 + c}`,
      `V ${302 - b / 2}`,
      "H 35",
      `V ${158 + a / 2}`,
      `H ${91 + b / 2}`,
      `V ${91 - c / 3}`,
      `H ${112 + a}`,
      "Z",
    ].join(" ");
  }

  if (level === 2) {
    return [
      `M ${108 + a} 35`,
      `L ${267 + b} ${50 + c}`,
      `L ${250 + c} ${104 + b}`,
      `L ${342 + a / 2} ${119 + c}`,
      `L ${321 + b / 2} ${184 + a / 2}`,
      `L 382 ${211 + c / 2}`,
      `L ${353 - c / 2} ${294 + b / 2}`,
      `L ${286 + a / 3} ${281 + c}`,
      `L ${258 + b / 2} 372`,
      `L ${170 - c / 2} ${344 - b / 3}`,
      `L ${86 + a / 3} 378`,
      `L ${70 + c / 2} ${286 + b / 3}`,
      `L 24 ${238 - a / 3}`,
      `L ${63 + b / 2} ${153 + c / 2}`,
      `L ${48 + a / 3} 74`,
      `L ${128 - c / 3} ${92 + b / 3}`,
      "Z",
    ].join(" ");
  }

  return [
    `M ${92 + a} 26`,
    `L ${196 + b / 2} ${69 - c / 3}`,
    `L ${281 + a / 3} 37`,
    `L ${264 + c / 2} ${112 + b / 2}`,
    `L ${356 + b / 3} ${92 + a / 2}`,
    `L ${332 + c / 2} ${174 + b / 3}`,
    `L 390 ${229 - c / 3}`,
    `L ${331 - a / 4} ${274 + b / 3}`,
    `L ${348 - c / 3} 357`,
    `L ${253 + b / 3} ${331 - a / 4}`,
    `L ${198 + c / 3} 389`,
    `L ${145 - b / 3} ${326 + a / 4}`,
    `L ${52 + c / 3} 359`,
    `L ${73 - a / 4} ${274 - b / 3}`,
    `L 13 ${218 + c / 3}`,
    `L ${74 + b / 3} ${168 - a / 4}`,
    `L ${43 + c / 3} 80`,
    `L ${129 - b / 3} ${102 + a / 4}`,
    "Z",
  ].join(" ");
}

function trianglePoints(questionIndex: number) {
  const nudge = (questionIndex * 3) % 12;
  return [
    `${24 + nudge},174 105,18 ${179 - nudge},174`,
    `18,26 ${181 - nudge},70 46,181`,
    `${35 + nudge},18 181,30 151,181`,
    `20,164 ${81 + nudge},28 184,184`,
    `35,35 176,18 ${94 + nudge},180`,
    `18,92 180,25 ${164 - nudge},180`,
    `${28 + nudge},180 58,22 183,111`,
    `20,20 ${176 - nudge},45 112,182`,
  ];
}

function createQuestion(level: 1 | 2 | 3, index: number): ImageBankQuestion {
  const id = `image-l${level}-q${String(index + 1).padStart(3, "0")}`;
  const correctPieces = crops.map((crop, pieceIndex) => ({
    id: `${id}-correct-${pieceIndex + 1}`,
    kind: "crop" as const,
    crop,
  }));
  const distractors = trianglePoints(index + level * 10).map((points, pieceIndex) => ({
    id: `${id}-wrong-${pieceIndex + 1}`,
    kind: "triangle" as const,
    points,
  }));
  return {
    id,
    level,
    targetPath: targetPath(level, index),
    correctPieces,
    distractors,
    correctAnswerIds: correctPieces.map((piece) => piece.id),
    requiredSelections: 4,
  };
}

export const imageQuestionBank: ImageBankQuestion[] = ([1, 2, 3] as const).flatMap(
  (level) => Array.from({ length: 10 }, (_, index) => createQuestion(level, index)),
);
