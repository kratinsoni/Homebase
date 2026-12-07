import { useQuery } from "@tanstack/react-query";

export type ModelOption = {
  id: string;
  label: string;
  /** A short hint shown under the name, for example "Fast" */
  note?: string;
};

/**
 * Suggested models for each provider. The first one is picked when the user
 * switches to that provider. Providers rename and retire models often, so the
 * picker also lets the user type any other model ID.
 *
 * OpenRouter is not listed here: its list is loaded live (see useProviderModels).
 */
export const SUGGESTED_MODELS: Record<string, ModelOption[]> = {
  gemini: [
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "Fast, a good default" },
    { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", note: "Most capable · preview" },
    { id: "gemini-3-flash-preview", label: "Gemini 3 Flash", note: "Preview" },
  ],
  openai: [
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", note: "Most capable" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", note: "Balanced" },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", note: "Balanced, lower cost" },
    { id: "gpt-6-luna", label: "GPT-6 Luna", note: "Fastest, lowest cost" },
  ],
  groq: [
    { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", note: "Most capable" },
    { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", note: "Versatile" },
    { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B", note: "Fast" },
    { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B", note: "Fastest" },
  ],
};

/** The model to pick when the user switches to a provider ("" = the user must choose). */
export function defaultModelFor(provider: string): string {
  return SUGGESTED_MODELS[provider]?.[0]?.id ?? "";
}

type OpenRouterModel = {
  id: string;
  name?: string;
  context_length?: number;
  supported_parameters?: string[];
};

// Public endpoint: no API key needed. https://openrouter.ai/docs/api-reference/list-available-models
async function fetchOpenRouterModels(): Promise<ModelOption[]> {
  const res = await fetch("https://openrouter.ai/api/v1/models");
  if (!res.ok) throw new Error(`Could not load models (${res.status})`);
  const body: { data?: OpenRouterModel[] } = await res.json();

  return (body.data ?? [])
    // The agent calls tools, so only list models that support them
    .filter((m) => m.supported_parameters?.includes("tools"))
    .map((m) => ({
      id: m.id,
      label: m.name || m.id,
      note: m.context_length ? `${Math.round(m.context_length / 1000)}K context` : undefined,
    }));
}

/** The models to offer for a provider. */
export function useProviderModels(provider: string) {
  const live = provider === "openrouter";
  const openrouter = useQuery({
    queryKey: ["openrouterModels"],
    queryFn: fetchOpenRouterModels,
    enabled: live,
    staleTime: 60 * 60 * 1000, // the list changes slowly
  });

  if (live) {
    return {
      models: openrouter.data ?? [],
      isLoading: openrouter.isLoading,
      error: openrouter.error as Error | null,
      retry: () => void openrouter.refetch(),
    };
  }
  return { models: SUGGESTED_MODELS[provider] ?? [], isLoading: false, error: null, retry: () => {} };
}
