import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ComplaintModelData {
  classes: string[];
  vocab: Record<string, number>;
  idf: Record<string, number>;
  class_weights: Record<string, Record<string, number>>;
  class_bias: Record<string, number>;
}

export interface PredictionResult {
  category: string;
  confidence: number;
  scores: Record<string, number>;
}

const MODEL_PATH = path.resolve(__dirname, '..', 'ml', 'complaint_model.json');

let cachedModel: ComplaintModelData | null = null;

function loadModel(): ComplaintModelData {
  if (cachedModel) return cachedModel;
  const raw = fs.readFileSync(MODEL_PATH, 'utf-8');
  cachedModel = JSON.parse(raw) as ComplaintModelData;
  return cachedModel;
}

function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const words = lower.match(/\b[a-z]{3,}\b/g) || [];
  const bigrams: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    bigrams.push(`${words[i]}_${words[i + 1]}`);
  }
  return [...words, ...bigrams];
}

export function predictComplaintCategory(text: string): PredictionResult {
  if (!text || !text.trim()) {
    return {
      category: 'Waste Management',
      confidence: 0.0,
      scores: {
        'Waste Management': 33.3,
        'Hospital Services': 33.3,
        'Road Management': 33.3,
      },
    };
  }

  const model = loadModel();
  const tokens = tokenize(text);

  if (tokens.length === 0) {
    const uniform: Record<string, number> = {};
    for (const cls of model.classes) {
      uniform[cls] = 33.3;
    }
    return {
      category: model.classes[0] || 'Waste Management',
      confidence: 33.3,
      scores: uniform,
    };
  }

  const counts = new Map<string, number>();
  for (const tok of tokens) {
    counts.set(tok, (counts.get(tok) || 0) + 1);
  }

  const rawScores: Record<string, number> = {};
  for (const cls of model.classes) {
    let score = model.class_bias[cls] ?? 0.0;
    const weights = model.class_weights[cls] || {};
    for (const [tok, cnt] of counts.entries()) {
      if (Object.prototype.hasOwnProperty.call(model.vocab, tok)) {
        const tf = 1.0 + Math.log(cnt);
        const idf = model.idf[tok] ?? 1.0;
        score += tf * idf * (weights[tok] ?? 0.0);
      }
    }
    rawScores[cls] = score;
  }

  const maxScore = Math.max(...Object.values(rawScores));
  const expScores: Record<string, number> = {};
  let sumExp = 0;
  for (const [cls, score] of Object.entries(rawScores)) {
    const val = Math.exp(score - maxScore);
    expScores[cls] = val;
    sumExp += val;
  }
  if (sumExp === 0) sumExp = 1.0;

  const scores: Record<string, number> = {};
  for (const [cls, val] of Object.entries(expScores)) {
    scores[cls] = Math.round((val / sumExp) * 1000) / 10;
  }

  const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [bestCategory, confidence] = sorted[0];

  return {
    category: bestCategory,
    confidence,
    scores,
  };
}
