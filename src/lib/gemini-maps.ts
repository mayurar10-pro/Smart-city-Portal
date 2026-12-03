import { GoogleGenAI } from '@google/genai';

export interface GroundedPlaceLink {
  title: string;
  uri: string;
  snippets: string[];
}

export interface GroundedMapsResult {
  text: string;
  places: GroundedPlaceLink[];
}

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractMapsChunks(response: unknown): GroundedPlaceLink[] {
  const candidate = (response as { candidates?: Array<{ groundingMetadata?: { groundingChunks?: Array<{ maps?: { uri?: string; title?: string; placeAnswerSources?: { reviewSnippets?: Array<{ content?: string }> } } }> } }> })?.candidates?.[0];
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seen = new Set<string>();
  const places: GroundedPlaceLink[] = [];

  for (const chunk of chunks) {
    const uri = chunk?.maps?.uri;
    const title = chunk?.maps?.title;
    if (!uri) continue;
    if (seen.has(uri)) continue;
    seen.add(uri);

    const snippets: string[] = [];
    const rawSnippets = chunk?.maps?.placeAnswerSources?.reviewSnippets;
    if (Array.isArray(rawSnippets)) {
      for (const snip of rawSnippets) {
        if (snip && typeof snip.content === 'string' && snip.content.trim()) {
          snippets.push(snip.content.trim());
        }
      }
    }

    places.push({
      title: title || 'View on Google Maps',
      uri,
      snippets,
    });
  }

  return places;
}

export async function findCivicServicesWithGrounding(params: {
  query: string;
  category?: string;
  lat?: number | null;
  lng?: number | null;
}): Promise<GroundedMapsResult> {
  const ai = getGenAIClient();
  if (!ai) {
    throw new Error('Live Maps service search is currently unavailable.');
  }

  const sectorNote =
    params.category && params.category !== 'All'
      ? `Focus on the "${params.category}" civic domain (Waste Management, Hospital Services, or Road Management).`
      : 'Focus on civic facilities, hospitals, waste/recycling centers, or road/transit corridors.';

  const prompt = [
    `You are a civic service locator assistant for SmartCity Connect.`,
    sectorNote,
    `User query: "${params.query.trim()}"`,
    `Provide a concise, factual summary of the best matching real places, hospitals, recycling centers, or civic landmarks with addresses/hours if available in grounding data.`,
  ].join('\n');

  const config: Record<string, unknown> = {
    tools: [{ googleMaps: {} }],
  };

  if (
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng)
  ) {
    config.toolConfig = {
      retrievalConfig: {
        latLng: {
          latitude: params.lat,
          longitude: params.lng,
        },
      },
    };
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config,
  });

  return {
    text: response.text || 'No grounded places found for this query.',
    places: extractMapsChunks(response),
  };
}

export async function getIssueLandmarkContext(params: {
  lat: number;
  lng: number;
  address?: string;
  category?: string;
  title?: string;
}): Promise<GroundedMapsResult> {
  const ai = getGenAIClient();
  if (!ai) {
    throw new Error('Landmark context lookup is currently unavailable.');
  }

  const prompt = [
    `Identify 2 to 4 prominent nearby landmarks, major intersections, hospitals, or civic buildings near coordinates (${params.lat.toFixed(5)}, ${params.lng.toFixed(5)})${params.address ? ` (near "${params.address}")` : ''}.`,
    params.category ? `This is for a municipal "${params.category}" field inspection team.` : '',
    params.title ? `Reported issue summary: "${params.title}".` : '',
    `Give a crisp 2-3 sentence spatial reference summary so municipal workers can locate the exact spot quickly.`,
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      tools: [{ googleMaps: {} }],
      toolConfig: {
        retrievalConfig: {
          latLng: {
            latitude: params.lat,
            longitude: params.lng,
          },
        },
      },
    },
  });

  return {
    text: response.text || '',
    places: extractMapsChunks(response),
  };
}
