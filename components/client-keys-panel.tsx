"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { KeyRound, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hr } from "@/lib/i18n/hr";
import { normalizeClient } from "@/lib/clients/payer-keys";
import {
  getSessionClientKeys,
  isSelfPayerKey,
  removeClientPayerKey,
  removeClientPayerKeys,
  setClientPayerKey,
} from "@/lib/services/client-keys";

type LinkedClient = {
  name: string;
  resettable: boolean;
};

type ClientEntry = {
  name: string;
  normalized: string;
  payerKey: string;
  isCustomKey: boolean;
  linked: LinkedClient[];
};

type PayerGroup = {
  payerKey: string;
  clients: string[];
  hasAliases?: boolean;
  resettable?: boolean;
};

type ExtraAlias = {
  name: string;
  payerKey: string;
};

type Suggestion = {
  payerKey: string;
  clients: string[];
};

type ClientKeysPanelProps = {
  sessionId: string;
  onKeysChanged?: () => void | Promise<void>;
  suggestionsHost?: HTMLElement | null;
  refreshToken?: number;
};

const DISMISSED_SUGGESTIONS_KEY = "invoicematch-dismissed-suggestions";

function payerKeyListId(sessionId: string, clientName: string) {
  return `payer-keys-${sessionId}-${encodeURIComponent(clientName)}`;
}

function parseDismissedSuggestions(raw: string | null): string[] {
  if (!raw) return [];
  const parsed = JSON.parse(raw) as unknown;
  return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
}

function readDismissedSuggestions(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const stored = parseDismissedSuggestions(localStorage.getItem(DISMISSED_SUGGESTIONS_KEY));
    const earlier = parseDismissedSuggestions(sessionStorage.getItem(DISMISSED_SUGGESTIONS_KEY));
    const merged = [...new Set([...stored, ...earlier])];
    if (earlier.length > 0) {
      localStorage.setItem(DISMISSED_SUGGESTIONS_KEY, JSON.stringify(merged));
      sessionStorage.removeItem(DISMISSED_SUGGESTIONS_KEY);
    }
    return merged;
  } catch {
    return [];
  }
}

function suggestionDismissId(suggestion: Suggestion) {
  return [...suggestion.clients].sort((a, b) => a.localeCompare(b, "hr")).join("\n");
}

function isSuggestionDismissed(suggestion: Suggestion, dismissed: string[]) {
  const id = suggestionDismissId(suggestion);
  const legacy = `${suggestion.payerKey}|${suggestion.clients.join("|")}`;
  return dismissed.includes(id) || dismissed.includes(legacy);
}

function matchesListSearch(query: string, parts: (string | undefined | null)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return parts
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(q);
}

export function ClientKeysPanel({
  sessionId,
  onKeysChanged,
  suggestionsHost,
  refreshToken = 0,
}: ClientKeysPanelProps) {
  const [clients, setClients] = useState<ClientEntry[]>([]);
  const [groups, setGroups] = useState<PayerGroup[]>([]);
  const [extraAliases, setExtraAliases] = useState<ExtraAlias[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [allPayerKeys, setAllPayerKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [newAliasName, setNewAliasName] = useState("");
  const [newAliasKey, setNewAliasKey] = useState("");
  const [listSearch, setListSearch] = useState("");
  const [showUnpaired, setShowUnpaired] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [skippedSuggestionNames, setSkippedSuggestionNames] = useState<Record<string, string[]>>({});
  const [dismissedSuggestions, setDismissedSuggestions] = useState<string[]>([]);

  const sessionClientNames = new Set(clients.map((c) => c.name));

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    setLoadError(null);
    try {
      const data = await getSessionClientKeys(sessionId);
      setClients(data.clients);
      setGroups(data.groups);
      setExtraAliases(data.extraAliases ?? []);
      setSuggestions(data.suggestions ?? []);
      setAllPayerKeys(data.allPayerKeys);
      setDraftKeys({});
      setSkippedSuggestionNames({});
    } catch (err) {
      setClients([]);
      setExtraAliases([]);
      setSuggestions([]);
      setLoadError(err instanceof Error ? err.message : hr.clientKeys.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    setDismissedSuggestions(readDismissedSuggestions());
  }, []);

  useEffect(() => {
    void load(refreshToken === 0);
  }, [load, refreshToken]);

  const pairedPayerKeys = useMemo(
    () => new Set(groups.filter((group) => group.clients.length > 1).map((group) => group.payerKey)),
    [groups],
  );

  const filteredClients = useMemo(
    () =>
      clients.filter((client) => {
        if (showUnpaired && (client.linked ?? []).length > 0) return false;
        return matchesListSearch(listSearch, [
          client.name,
          client.normalized,
          client.payerKey,
          draftKeys[client.name],
          ...(client.linked ?? []).map((link) => link.name),
        ]);
      }),
    [clients, draftKeys, listSearch, showUnpaired],
  );

  const filteredGroups = useMemo(
    () =>
      showUnpaired
        ? []
        : groups.filter(
            (g) =>
              g.clients.length > 1 &&
              (matchesListSearch(listSearch, [g.payerKey]) ||
                g.clients.some((c) => matchesListSearch(listSearch, [c]))),
          ),
    [groups, listSearch, showUnpaired],
  );

  const filteredExtraAliases = useMemo(() => {
    const aliasesOnKey = new Map<string, number>();
    for (const alias of extraAliases) {
      aliasesOnKey.set(alias.payerKey, (aliasesOnKey.get(alias.payerKey) ?? 0) + 1);
    }
    return extraAliases.filter((alias) => {
      const sharesKey =
        pairedPayerKeys.has(alias.payerKey) || (aliasesOnKey.get(alias.payerKey) ?? 0) > 1;
      if (showUnpaired && sharesKey) return false;
      return matchesListSearch(listSearch, [alias.name, alias.payerKey]);
    });
  }, [extraAliases, listSearch, pairedPayerKeys, showUnpaired]);

  const saveMapping = async (clientName: string, payerKey: string) => {
    const trimmedKey = payerKey.trim();
    if (!trimmedKey) return false;
    if (isSelfPayerKey(clientName, trimmedKey)) return false;

    setSaving(clientName);
    try {
      await setClientPayerKey(clientName, trimmedKey);
      await load();
      onKeysChanged?.();
      return true;
    } finally {
      setSaving(null);
    }
  };

  const saveKey = (clientName: string) => saveMapping(clientName, draftKeys[clientName] ?? "");

  const addAlias = async () => {
    const name = newAliasName.trim();
    const key = newAliasKey.trim();
    if (!name || !key) return;

    const saved = await saveMapping(name, key);
    if (!saved) return;
    setNewAliasName("");
    setNewAliasKey("");
  };

  const resetKey = async (clientName: string) => {
    setSaving(clientName);
    try {
      await removeClientPayerKey(clientName);
      await load();
      onKeysChanged?.();
    } finally {
      setSaving(null);
    }
  };

  const suggestionId = (suggestion: Suggestion) =>
    `${suggestion.payerKey}|${suggestion.clients.join("|")}`;

  const selectedSuggestionNames = (suggestion: Suggestion) => {
    const skipped = new Set(skippedSuggestionNames[suggestionId(suggestion)] ?? []);
    return suggestion.clients.filter((name) => !skipped.has(name));
  };

  const toggleSuggestionName = (suggestion: Suggestion, name: string) => {
    const id = suggestionId(suggestion);
    setSkippedSuggestionNames((current) => {
      const skipped = new Set(current[id] ?? []);
      if (skipped.has(name)) skipped.delete(name);
      else skipped.add(name);
      return { ...current, [id]: [...skipped] };
    });
  };

  const applySuggestion = async (suggestion: Suggestion) => {
    const names = selectedSuggestionNames(suggestion);
    if (names.length === 0) return;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setSaving(`suggest:${suggestion.payerKey}`);
    try {
      for (const name of names) {
        if (isSelfPayerKey(name, suggestion.payerKey)) continue;
        await setClientPayerKey(name, suggestion.payerKey);
      }
      if (names.length < suggestion.clients.length) dismissSuggestion(suggestion);
      await load();
      await onKeysChanged?.();
    } finally {
      setSaving(null);
      const restore = () => window.scrollTo(scrollX, scrollY);
      requestAnimationFrame(() => {
        restore();
        requestAnimationFrame(restore);
      });
    }
  };

  const dismissSuggestion = (suggestion: Suggestion) => {
    const id = suggestionDismissId(suggestion);
    setDismissedSuggestions((current) => {
      const next = current.includes(id) ? current : [...current, id];
      localStorage.setItem(DISMISSED_SUGGESTIONS_KEY, JSON.stringify(next));
      return next;
    });
  };

  const resetGroup = async (group: PayerGroup) => {
    const savingId = `group:${group.payerKey}`;
    setSaving(savingId);
    try {
      await removeClientPayerKeys(group.clients);
      await load();
      onKeysChanged?.();
    } finally {
      setSaving(null);
    }
  };

  const visibleSuggestions = suggestions.filter(
    (suggestion) => !isSuggestionDismissed(suggestion, dismissedSuggestions),
  );

  const suggestionSection: ReactNode =
    visibleSuggestions.length === 0 ? null : (
      <section className="rounded-md border p-3">
        <p className="text-sm font-medium">{hr.clientKeys.suggestions}</p>
        <p className="mt-1 text-xs text-muted-foreground">{hr.clientKeys.suggestionsHint}</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleSuggestions.map((suggestion) => {
            const selected = selectedSuggestionNames(suggestion);
            const savingSuggestion = saving === `suggest:${suggestion.payerKey}`;
            return (
              <div key={suggestionId(suggestion)} className="space-y-1.5 rounded-md border bg-muted/30 p-3">
                <div className="flex items-start justify-between gap-1">
                  <p className="font-medium text-foreground">{suggestion.payerKey}</p>
                  <button
                    type="button"
                    className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={hr.clientKeys.dismissSuggestion}
                    onClick={() => dismissSuggestion(suggestion)}
                  >
                    <X className="size-3" />
                  </button>
                </div>
                <ul className="space-y-0.5">
                  {suggestion.clients.map((name) => {
                    const checked = selected.includes(name);
                    return (
                      <li key={name}>
                        <label className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={checked}
                            disabled={savingSuggestion}
                            onChange={() => toggleSuggestionName(suggestion, name)}
                          />
                          <span className="min-w-0 break-words" title={name}>
                            {name}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-1.5 text-[11px]"
                  disabled={savingSuggestion || selected.length === 0}
                  onClick={() => void applySuggestion(suggestion)}
                >
                  {savingSuggestion ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    hr.clientKeys.applySuggestion
                  )}
                </Button>
              </div>
            );
          })}
        </div>
      </section>
    );

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center py-12">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {suggestionsHost && suggestionSection
        ? createPortal(suggestionSection, suggestionsHost)
        : null}
      <div className="shrink-0">
        <h3 className="flex items-center gap-2 font-medium">
          <KeyRound className="size-4 shrink-0" />
          {hr.clientKeys.title}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">{hr.clientKeys.description}</p>
        {loadError ? <p className="mt-1 text-xs text-destructive">{loadError}</p> : null}
      </div>

      <div className="shrink-0 space-y-1">
        <Input
          className="h-8 text-xs"
          placeholder={hr.clientKeys.filterClientsPlaceholder}
          value={listSearch}
          onChange={(e) => setListSearch(e.target.value)}
        />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="size-3.5"
            checked={showUnpaired}
            onChange={(e) => setShowUnpaired(e.target.checked)}
          />
          {hr.clientKeys.showUnpaired}
        </label>
        {listSearch.trim() || showUnpaired ? (
          <p className="text-xs text-muted-foreground">
            {hr.clientKeys.showingClients(filteredClients.length, clients.length)}
          </p>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        {filteredGroups.length > 0 && (
          <div className="max-h-44 min-h-0 shrink-0 overflow-y-auto overflow-x-hidden rounded-lg border bg-muted/30 p-3">
            <p className="mb-2 text-xs font-medium">{hr.clientKeys.groups}</p>
            <div className="space-y-2">
              {filteredGroups.map((g) => (
                <div key={g.payerKey} className="min-w-0 text-xs">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span
                      className="inline-block min-w-0 max-w-full truncate rounded-full border px-2 py-0.5 font-mono text-[11px]"
                      title={g.payerKey}
                    >
                      {g.payerKey}
                    </span>
                    {g.resettable && (
                      <button
                        type="button"
                        className="inline-flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground underline hover:text-foreground"
                        disabled={saving === `group:${g.payerKey}`}
                        onClick={() => resetGroup(g)}
                      >
                        {saving === `group:${g.payerKey}` && (
                          <Loader2 className="size-3 animate-spin" />
                        )}
                        {hr.clientKeys.resetGroup}
                      </button>
                    )}
                  </div>
                  <ul className="ml-1 list-inside list-disc text-muted-foreground">
                    {g.clients.map((c) => (
                      <li key={c} className="truncate" title={c}>
                        {c}
                        {!sessionClientNames.has(c) && (
                          <span className="ml-1 text-[10px] italic">
                            ({hr.clientKeys.aliasOutsideImport})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden pr-0.5">
          {filteredClients.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {showUnpaired && !listSearch.trim()
                ? hr.clientKeys.noUnpaired
                : hr.clientKeys.noFilterResults}
            </p>
          ) : (
            filteredClients.map((client) => {
              const draftKey = draftKeys[client.name] ?? "";
              const selfDraft = isSelfPayerKey(client.name, draftKey);
              return (
              <div key={client.name} className="space-y-1.5 rounded border p-2">
                <p className="truncate text-xs font-medium" title={client.name}>
                  {client.name}
                </p>
                {client.isCustomKey && (
                  <p className="truncate font-mono text-[11px] text-muted-foreground" title={client.payerKey}>
                    {client.payerKey}
                  </p>
                )}
                {(client.linked ?? []).length > 0 && (
                  <div className="space-y-0.5">
                    <p className="text-[10px] font-medium text-muted-foreground">
                      {hr.clientKeys.samePayer}
                    </p>
                    <ul className="space-y-1">
                      {(client.linked ?? []).map((link) => (
                        <li key={link.name} className="min-w-0 text-[11px] text-muted-foreground">
                          <p className="truncate" title={link.name}>
                            {link.name}
                            {!sessionClientNames.has(link.name) && (
                              <span className="ml-1 text-[10px] italic">
                                ({hr.clientKeys.aliasOutsideImport})
                              </span>
                            )}
                          </p>
                          {link.resettable && (
                            <button
                              type="button"
                              className="text-[11px] underline hover:text-foreground"
                              disabled={saving === link.name}
                              onClick={() => resetKey(link.name)}
                            >
                              {hr.clientKeys.reset}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="flex gap-1">
                  <Input
                    list={payerKeyListId(sessionId, client.name)}
                    className="h-7 text-xs"
                    placeholder={hr.clientKeys.keyPlaceholder}
                    value={draftKey}
                    onChange={(e) =>
                      setDraftKeys((d) => ({ ...d, [client.name]: e.target.value }))
                    }
                  />
                  <Button
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    disabled={saving === client.name || !draftKey.trim() || selfDraft}
                    onClick={() => saveKey(client.name)}
                  >
                    {saving === client.name ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      hr.clientKeys.save
                    )}
                  </Button>
                </div>
                {selfDraft && (
                  <p className="text-[11px] text-destructive">{hr.clientKeys.selfKey}</p>
                )}
                <datalist id={payerKeyListId(sessionId, client.name)}>
                  {allPayerKeys
                    .filter((key) => normalizeClient(key) !== client.normalized)
                    .map((key) => (
                      <option key={key} value={key} />
                    ))}
                </datalist>
                {client.isCustomKey && (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline hover:text-foreground"
                    onClick={() => resetKey(client.name)}
                  >
                    {hr.clientKeys.reset}
                  </button>
                )}
              </div>
              );
            })
          )}

          {filteredExtraAliases.length > 0 && (
            <div className="min-w-0 space-y-2 overflow-hidden border-t pt-3">
              <p className="text-xs font-medium text-muted-foreground">
                {hr.clientKeys.savedAliases}
              </p>
              {filteredExtraAliases.map((alias) => (
                <div
                  key={alias.name}
                  className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium" title={alias.name}>
                      {alias.name}
                    </p>
                    <p className="truncate text-muted-foreground">
                      → <span className="font-mono">{alias.payerKey}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    className="shrink-0 text-muted-foreground underline hover:text-foreground"
                    disabled={saving === alias.name}
                    onClick={() => resetKey(alias.name)}
                  >
                    {hr.clientKeys.reset}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <datalist id={`payer-keys-${sessionId}-alias`}>
        {allPayerKeys
          .filter(
            (key) =>
              !newAliasName.trim() || normalizeClient(key) !== normalizeClient(newAliasName),
          )
          .map((key) => (
            <option key={key} value={key} />
          ))}
      </datalist>

      <div className="shrink-0 space-y-2 rounded-lg border border-dashed p-3">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          <Plus className="size-3.5" />
          {hr.clientKeys.addAlias}
        </p>
        <p className="text-xs text-muted-foreground">{hr.clientKeys.addAliasHint}</p>
        <Input
          className="h-7 text-xs"
          placeholder={hr.clientKeys.aliasNamePlaceholder}
          value={newAliasName}
          onChange={(e) => setNewAliasName(e.target.value)}
        />
        <div className="flex gap-1">
          <Input
            list={`payer-keys-${sessionId}-alias`}
            className="h-7 text-xs"
            placeholder={hr.clientKeys.keyPlaceholder}
            value={newAliasKey}
            onChange={(e) => setNewAliasKey(e.target.value)}
          />
          <Button
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            disabled={
              saving === "__new__" ||
              !newAliasName.trim() ||
              !newAliasKey.trim() ||
              isSelfPayerKey(newAliasName, newAliasKey)
            }
            onClick={() => {
              setSaving("__new__");
              void addAlias().finally(() => setSaving(null));
            }}
          >
            {saving === "__new__" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              hr.clientKeys.add
            )}
          </Button>
        </div>
        {isSelfPayerKey(newAliasName, newAliasKey) && (
          <p className="text-[11px] text-destructive">{hr.clientKeys.selfKey}</p>
        )}
      </div>
    </div>
  );
}
