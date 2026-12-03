"use client";

import { SafeImage } from "@/components/SafeImage";
import Image from "next/image";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Mic, MicOff, Search, Sparkles } from "lucide-react";
import { categories, imageUrl, productPath, type Product } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { useI18n } from "@/components/I18nProvider";
import { categoryLabel } from "@/lib/i18n/categories";

type AiAnswer = { answer: string; products: Product[]; suggestions: string[]; categorySuggestions: string[]; available: boolean };
type SpeechResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type SpeechWindow = Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
const assistantUnavailableMessage = "The Bazaar shopping assistant is temporarily unavailable. You can still search the catalog or browse categories.";

const promptSuggestions = [
  "Show me red sarees under ৳3000",
  "I need Bangladeshi snacks",
  "Recommend Eid gift ideas"
];

function inferAiMode(query: string): "search" | "compare" | "gift" | "similar" | "category" {
  const value = query.toLowerCase();
  if (/\b(compare|versus|vs\.?)\b/.test(value)) return "compare";
  if (/\b(gift|gifts|present|presents)\b/.test(value)) return "gift";
  if (/\b(similar|like this|alternatives?)\b/.test(value)) return "similar";
  if (/\b(category|categories)\b/.test(value)) return "category";
  return "search";
}

function isProduct(value: unknown): value is Product {
  if (typeof value !== "object" || value === null) return false;
  return "id" in value && typeof value.id === "string" &&
    "name" in value && typeof value.name === "string" &&
    "description" in value && typeof value.description === "string" &&
    "category" in value && typeof value.category === "string" &&
    "price" in value && typeof value.price === "number" &&
    "rating" in value && typeof value.rating === "number" &&
    "reviewCount" in value && typeof value.reviewCount === "number" &&
    "image" in value && typeof value.image === "string";
}

function parseAiAnswer(value: unknown): AiAnswer | null {
  if (typeof value !== "object" || value === null || !("answer" in value) ||
      typeof value.answer !== "string" || !("products" in value) || !Array.isArray(value.products)) {
    return null;
  }
  return {
    answer: value.answer,
    products: value.products.filter(isProduct),
    suggestions: "suggestions" in value && Array.isArray(value.suggestions) ? value.suggestions.filter((item): item is string => typeof item === "string") : [],
    categorySuggestions: "categorySuggestions" in value && Array.isArray(value.categorySuggestions) ? value.categorySuggestions.filter((item): item is string => typeof item === "string") : [],
    available: !("available" in value) || value.available !== false
  };
}

function errorMessage(value: unknown, fallback: string) {
  return typeof value === "object" && value !== null && "error" in value
    ? String(value.error)
    : fallback;
}

export function MarketplaceSearch() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [aiMode, setAiMode] = useState(false);
  const [suggestions, setSuggestions] = useState<Product[]>([]);
  const [smartSuggestions, setSmartSuggestions] = useState<string[]>([]);
  const [suggestionError, setSuggestionError] = useState("");
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const [aiError, setAiError] = useState("");
  const [loading, setLoading] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const visibleSuggestions = query.trim().length < 2 ? [] : suggestions;

  const matchingCategories = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return categories.slice(0, 4);
    return categories.filter((category) => (category.name.toLowerCase().includes(needle) || categoryLabel(category.slug, category.name, locale).includes(needle))).slice(0, 3);
  }, [query, locale]);

  useEffect(() => () => recognitionRef.current?.stop(), []);

  useEffect(() => {
    function openAiSearch() {
      setAiMode(true);
      setOpen(true);
      inputRef.current?.focus();
      searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    window.addEventListener("gramerbazaar:open-ai-search", openAiSearch);
    return () => window.removeEventListener("gramerbazaar:open-ai-search", openAiSearch);
  }, []);

  useEffect(() => {
    const needle = query.trim();
    const controller = new AbortController();
    if (needle.length < 2) return () => controller.abort();

    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search/suggestions?q=${encodeURIComponent(needle)}`, { signal: controller.signal });
        const body: unknown = await response.json();
        if (!response.ok) throw new Error(errorMessage(body, "Suggestions are temporarily unavailable."));
        if (typeof body !== "object" || body === null || !("products" in body) || !Array.isArray(body.products)) {
          throw new Error("Suggestions are temporarily unavailable.");
        }
        setSuggestions(body.products.filter(isProduct));
        setSuggestionError("");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setSuggestionError(error instanceof Error ? error.message : "Suggestions are temporarily unavailable.");
      }
    }, 180);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [query, locale]);

  useEffect(() => {
    const value = query.trim();
    if (!aiMode || value.length < 5) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: value, mode: "autocomplete" }),
          signal: controller.signal
        });
        const body: unknown = await response.json();
        if (!response.ok || typeof body !== "object" || body === null || !("suggestions" in body) || !Array.isArray(body.suggestions)) return;
        setSmartSuggestions(body.suggestions.filter((item): item is string => typeof item === "string"));
      } catch {
        if (!controller.signal.aborted) setSmartSuggestions([]);
      }
    }, 850);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [aiMode, query]);

  function searchProducts(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const value = query.trim();
    if (!value) {
      inputRef.current?.focus();
      setOpen(true);
      return;
    }
    setOpen(false);
    setAiMode(false);
    router.push(`/search?q=${encodeURIComponent(value)}`);
  }

  async function searchWithAi(prompt = query, mode: "search" | "recommend" | "similar" | "compare" | "gift" | "category" = "search") {
    const value = prompt.trim();
    if (!value || loading) return;
    const requestMode = mode === "search" ? inferAiMode(value) : mode;
    setQuery(value);
    setAiMode(true);
    setOpen(true);
    setLoading(true);
    setAiError("");
    setAnswer(null);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: value, mode: requestMode })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(errorMessage(body, "AI search is unavailable right now."));
      const result = parseAiAnswer(body);
      if (!result) throw new Error("AI search returned an invalid response.");
      setAnswer(result);
    } catch (error) {
      setAiError(assistantUnavailableMessage);
    } finally {
      setLoading(false);
    }
  }

  function selectProduct(product: Product) {
    setOpen(false);
    router.push(productPath(product));
  }

  function selectCategory(slug: string, name: string) {
    setOpen(false);
    router.push(`/search?category=${encodeURIComponent(slug || categories.find((category) => category.name === name)?.slug || "")}`);
  }

  function startVoiceSearch() {
    const speechWindow = window as SpeechWindow;
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError(t("Voice search is not supported in this browser. You can type your search instead."));
      return;
    }
    setVoiceError("");
    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQuery(transcript);
        setAiMode(true);
        void searchWithAi(transcript);
      }
    };
    recognition.onerror = () => setVoiceError(t("We couldn't hear that. Please try again or type your search."));
    recognition.onend = () => {
      setVoiceListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    setAiMode(true);
    setOpen(true);
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      recognitionRef.current = null;
      setVoiceError(t("Voice search could not start. Please try again or type your search."));
    }
  }

  return (
    <div className="market-search" ref={searchRef}>
      <form action="/search" className={`search-box${aiMode ? " search-box-ai" : ""}`} onSubmit={(event) => aiMode ? (event.preventDefault(), void searchWithAi()) : searchProducts(event)}>
        <input
          ref={inputRef}
          aria-label={t("Search products or ask GramerBazaar AI")}
          aria-autocomplete="list"
          aria-controls="market-search-suggestions"
          autoComplete="off"
          name="q"
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onChange={(event) => {
            setQuery(event.target.value);
            setSuggestionError("");
            setAnswer(null);
            setAiError("");
            setSmartSuggestions([]);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={aiMode ? t("Describe what you’re looking for...") : t("Search products, vendors, categories and more...")}
          value={query}
        />
        <button
          className="search-ai-button"
          type="button"
          aria-label={aiMode ? t("Switch to product search") : t("Search with AI")}
          title={aiMode ? t("Switch to product search") : t("Ask GramerBazaar AI")}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (aiMode) {
              setAiMode(false);
              setAnswer(null);
              setAiError("");
              return;
            }
            setAiMode(true);
            if (query.trim()) void searchWithAi();
            else {
              setOpen(true);
              inputRef.current?.focus();
            }
          }}
        >{aiMode ? <Search size={16} /> : <Sparkles size={16} />}</button>
        <button
          className="search-ai-button"
          type="button"
          aria-label={voiceListening ? t("Stop voice search") : t("Search by voice")}
          title={t("Search by voice")}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (voiceListening) recognitionRef.current?.stop();
            else startVoiceSearch();
          }}
        >{voiceListening ? <MicOff size={16} /> : <Mic size={16} />}</button>
        <button className="search-submit" type="submit" aria-label={aiMode ? t("Ask GramerBazaar AI") : t("Search")}>
          {aiMode ? <Sparkles size={16} /> : <Search size={16} />}
        </button>
      </form>

      {open && <div className="search-dropdown" id="market-search-suggestions" role="region" aria-label={t("Search suggestions")} onMouseDown={(event) => event.preventDefault()}>
        {answer ? <>
          <div className="search-dropdown-heading"><Sparkles size={14} />{" "}{t("Bazaar AI recommendations")}</div>
          <p className="ai-answer">{answer.answer}</p>
          {answer.products.length > 0 && <div className="search-suggestions">{answer.products.map((product) => <button className="search-suggestion" type="button" key={product.id} onClick={() => selectProduct(product)}>
            <SafeImage src={imageUrl(product.image, 120)} alt="" width={42} height={42} />
            <span className="suggestion-copy"><strong>{product.name}</strong><small>{product.category}</small></span>
            <strong className="suggestion-price">{t.money(product.price)}</strong>
          </button>)}</div>}
          {answer.suggestions.length > 0 && <div className="search-ai-suggestions"><div className="search-dropdown-heading">{t("Try one of these searches")}</div>{answer.suggestions.map((suggestion) => <button type="button" key={suggestion} onClick={() => void searchWithAi(suggestion)}>{suggestion}</button>)}</div>}
          {answer.categorySuggestions.length > 0 && <div className="search-categories">{answer.categorySuggestions.map((name) => {
            const category = categories.find((item) => item.name.toLowerCase() === name.toLowerCase());
            return category ? <button type="button" key={category.slug} onClick={() => selectCategory(category.slug, category.name)}>{categoryLabel(category.slug, category.name, locale)}<ArrowRight size={13} /></button> : null;
          })}</div>}
        </> : <>
          <div className="search-dropdown-heading">{query.trim() ? t("Quick matches") : t("A little inspiration")}</div>
          {suggestionError && <p className="search-helper-error">{suggestionError}</p>}
          {query.trim() && <div className="search-suggestions">{visibleSuggestions.slice(0, 4).map((product) => <button className="search-suggestion" type="button" key={product.id} onClick={() => selectProduct(product)}>
            <SafeImage src={imageUrl(product.image, 120)} alt="" width={42} height={42} />
            <span className="suggestion-copy"><strong>{product.name}</strong><small>{product.category}</small></span>
            <strong className="suggestion-price">{t.money(product.price)}</strong>
          </button>)}</div>}
          {!query.trim() && <div className="search-categories">{matchingCategories.map((category) => <button type="button" key={category.slug} onClick={() => selectCategory(category.slug, category.name)}>{categoryLabel(category.slug, category.name, locale)}<ArrowRight size={13} /></button>)}</div>}
          {query.trim().length >= 2 && suggestions.length === 0 && !suggestionError && <p className="search-empty">{t("No quick matches yet. Search all products or ask AI for ideas.")}</p>}
          {query.trim() && <button className="search-all-results" type="button" onClick={() => searchProducts()}>{t("Search all products for “")}{query.trim()}” <ArrowRight size={14} /></button>}
          {aiMode && query.trim().length >= 5 && smartSuggestions.length > 0 && <div className="search-ai-suggestions"><div className="search-dropdown-heading"><Sparkles size={13} />{" "}{t("Smart suggestions")}</div>{smartSuggestions.map((suggestion) => <button type="button" key={suggestion} onClick={() => void searchWithAi(suggestion)}>{suggestion}</button>)}</div>}
          <div className="search-ai-suggestions">
            <div className="search-dropdown-heading"><Sparkles size={13} />{" "}{t("Try an AI search")}</div>
            {(query.trim() ? [`Ask AI: “${query.trim()}”`] : promptSuggestions).map((prompt) => <button type="button" key={prompt} onClick={() => void searchWithAi(query.trim() || prompt, prompt.toLowerCase().includes("gift") ? "gift" : "search")}>{prompt}</button>)}
          </div>
        </>}
        {loading && <p className="search-loading" role="status">{t("Finding thoughtful recommendations…")}</p>}
        {aiError && <p className="search-helper-error" role="alert">{aiError}</p>}
        {voiceError && <p className="search-helper-error" role="alert">{voiceError}</p>}
      </div>}
    </div>
  );
}
