"use client";

import React, { useMemo, useRef, useState, useEffect } from "react";
import { ChevronDown, Search } from "lucide-react";

export interface CountryDialOption {
  code: string;
  name: string;
  dial: string;
  placeholder: string;
}

export const COUNTRY_DIAL_OPTIONS: CountryDialOption[] = [
  { code: "GB", name: "United Kingdom", dial: "+44", placeholder: "7700 900123" },
  { code: "US", name: "United States", dial: "+1", placeholder: "415 555 0199" },
  { code: "TR", name: "Turkey", dial: "+90", placeholder: "551 995 44 39" },
  { code: "FR", name: "France", dial: "+33", placeholder: "6 12 34 56 78" },
  { code: "DE", name: "Germany", dial: "+49", placeholder: "170 1234567" },
  { code: "BE", name: "Belgium", dial: "+32", placeholder: "470 12 34 56" },
  { code: "CH", name: "Switzerland", dial: "+41", placeholder: "79 123 45 67" },
  { code: "NL", name: "Netherlands", dial: "+31", placeholder: "6 12345678" },
  { code: "ES", name: "Spain", dial: "+34", placeholder: "612 34 56 78" },
  { code: "IT", name: "Italy", dial: "+39", placeholder: "312 345 6789" },
  { code: "MA", name: "Morocco", dial: "+212", placeholder: "6 12 34 56 78" },
  { code: "DZ", name: "Algeria", dial: "+213", placeholder: "5 51 23 45 67" },
  { code: "TN", name: "Tunisia", dial: "+216", placeholder: "20 123 456" },
  { code: "AE", name: "UAE", dial: "+971", placeholder: "50 123 4567" },
];

export function combineDialAndNational(dial: string, nationalRaw: string): string {
  const trimmed = nationalRaw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("+")) {
    return trimmed.replace(/[\s\-().]/g, "");
  }
  const digitsOnly = trimmed.replace(/\D/g, "");
  if (!digitsOnly) return "";
  // Strip single leading national trunk '0' (e.g. 06 12 34 56 78 -> 612345678)
  const withoutTrunkZero = digitsOnly.startsWith("0")
    ? digitsOnly.slice(1)
    : digitsOnly;
  return `${dial}${withoutTrunkZero}`;
}

export function isValidE164(phone: string): boolean {
  return /^\+[1-9][0-9]{6,14}$/.test(phone);
}

export function PhoneCountryInput({
  id = "phone-input",
  value,
  onChange,
  onCountryChange,
  defaultCountryCode = "GB",
  error,
}: {
  id?: string;
  value: string;
  onChange: (e164: string) => void;
  onCountryChange?: (countryCode: string) => void;
  defaultCountryCode?: string;
  error?: string | null | undefined;
}) {
  const defaultOption =
    COUNTRY_DIAL_OPTIONS.find((c) => c.code === defaultCountryCode) ??
    COUNTRY_DIAL_OPTIONS[0]!;

  const [selected, setSelected] = useState<CountryDialOption>(defaultOption);
  const [national, setNational] = useState(() => {
    if (!value) return "";
    const matched = COUNTRY_DIAL_OPTIONS.find((c) => value.startsWith(c.dial));
    if (matched) {
      return value.slice(matched.dial.length);
    }
    return value;
  });
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!value) return;
    const matched = COUNTRY_DIAL_OPTIONS.find((c) => value.startsWith(c.dial));
    if (matched && matched.code !== selected.code) {
      setSelected(matched);
      setNational(value.slice(matched.dial.length));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [dropdownOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRY_DIAL_OPTIONS;
    return COUNTRY_DIAL_OPTIONS.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.dial.includes(q) ||
        c.code.toLowerCase().includes(q),
    );
  }, [query]);

  function handleSelectCountry(opt: CountryDialOption) {
    setSelected(opt);
    setDropdownOpen(false);
    setQuery("");
    onCountryChange?.(opt.code);
    onChange(combineDialAndNational(opt.dial, national));
  }

  function handleNationalChange(raw: string) {
    setNational(raw);
    onChange(combineDialAndNational(selected.dial, raw));
  }

  return (
    <div ref={containerRef} className="relative">
      <div
        className={[
          "flex items-stretch rounded-xl border bg-[#FFFDF8] transition-colors focus-within:border-[#1D3B2F]",
          error ? "border-[#8C2D19]" : "border-[#1D3B2F]/25",
        ].join(" ")}
      >
        <button
          type="button"
          onClick={() => setDropdownOpen((o) => !o)}
          aria-expanded={dropdownOpen}
          aria-label={`Country code ${selected.name} ${selected.dial}`}
          className="inline-flex items-center gap-1.5 px-3 min-h-[48px] border-r border-[#1D3B2F]/15 text-[15px] font-semibold text-[#1D3B2F] hover:bg-[#1D3B2F]/5 rounded-l-xl shrink-0 cursor-pointer"
        >
          <span className="text-[12px] font-bold tracking-wide text-[#3F594E]">
            {selected.code}
          </span>
          <span className="tabular-price">{selected.dial}</span>
          <ChevronDown className="h-4 w-4 text-[#3F594E]" aria-hidden="true" />
        </button>

        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          value={national}
          onChange={(e) => handleNationalChange(e.target.value)}
          placeholder={selected.placeholder}
          aria-invalid={Boolean(error)}
          className="flex-1 min-w-0 min-h-[48px] bg-transparent px-3.5 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none rounded-r-xl"
        />
      </div>

      {dropdownOpen && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-72 max-w-[calc(100vw-2.5rem)] rounded-2xl border border-[#1D3B2F]/20 bg-[#FFFDF8] shadow-xl overflow-hidden">
          <div className="flex items-center gap-2 border-b border-[#1D3B2F]/10 px-3 py-2">
            <Search className="h-4 w-4 text-[#3F594E] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country or +44..."
              className="w-full bg-transparent text-[14px] text-[#1D3B2F] placeholder:text-[#3F594E]/60 focus:outline-none"
            />
          </div>
          <ul className="max-h-52 overflow-y-auto py-1">
            {filtered.map((opt) => (
              <li key={opt.code}>
                <button
                  type="button"
                  onClick={() => handleSelectCountry(opt)}
                  className={[
                    "w-full flex items-center justify-between px-3.5 py-2.5 text-left text-[14px] hover:bg-[#F3ECE1] transition-colors cursor-pointer",
                    opt.code === selected.code
                      ? "bg-[#F3ECE1]/80 font-semibold text-[#1D3B2F]"
                      : "text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <span>
                    <span className="inline-block w-7 text-[12px] font-bold text-[#3F594E]">
                      {opt.code}
                    </span>
                    {opt.name}
                  </span>
                  <span className="tabular-price font-semibold text-[#A4522C]">
                    {opt.dial}
                  </span>
                </button>
              </li>
            ))}
            {filtered.length === 0 && (
              <li className="px-3.5 py-3 text-[13px] text-[#3F594E]">
                No country found
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
