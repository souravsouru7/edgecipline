"use client";

// The search panel. Three groups, each with its own loading, error and empty
// state, so one failing never hides the others:
//   Pages  — instant, on the device (works offline)
//   Trades — the trader's own trades in the current market (server)
//   Help   — Help Center answers (server)
// Server groups wait for 2+ characters and a 250ms pause in typing; a newer
// query cancels the older request.

import "./globalSearch.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Clock, FileText, Lock, MessageCircle, Search, WifiOff, X } from "lucide-react";
import { Badge, Button, EmptyState, Money, ResponsiveModal, Spinner } from "@/features/shared/components/ui";
import { MARKETS, useMarket } from "@/context/MarketContext";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { useNetworkStatus } from "@/features/shared/hooks/useNetworkStatus";
import useIsNarrow from "@/features/shared/hooks/useIsNarrow";
import { getTradeDetailUrl, getTradesUrl } from "@/utils/marketNavigation";
import { searchTrades } from "@/services/searchApi";
import { searchArticles } from "@/features/support/api/supportApi";
import { MAX_QUERY, highlightParts, normalize, quickLinks, searchPages } from "../searchIndex.mjs";
import { clearRecent, loadRecent, saveRecent } from "../recentSearches.mjs";

const DEBOUNCE_MS = 250;
const MIN_SERVER_CHARS = 2;

const MATCH_LABEL = {
  strategy: "Setup", setup: "Setup", mistakeTag: "Mistake", emotionalTags: "Emotion",
  sector: "Sector", underlying: "Underlying",
};

function useDebounced(value, ms) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function Highlight({ text, query }) {
  return highlightParts(text, query).map((part, i) =>
    part.match ? <mark key={i} className="ec-search__mark">{part.text}</mark> : <span key={i}>{part.text}</span>
  );
}

function errorText(error) {
  if (error?.isOffline || error?.code === "NETWORK_ERROR") return "No connection.";
  if (error?.status === 429) return "Too many searches. Wait a moment.";
  if (error?.code === "REQUEST_TIMEOUT" || error?.status === 503) return "This took too long. Try a more specific word.";
  return "Couldn't search right now.";
}

function GroupStatus({ query, emptyText }) {
  if (query.isFetching && !query.data) {
    return (
      <p className="ec-search__status" role="status">
        <Spinner size="16px" /> Searching…
      </p>
    );
  }
  if (query.isError) {
    return (
      <p className="ec-search__status ec-search__status--error" role="alert">
        {errorText(query.error)}
        <Button variant="ghost" size="sm" onClick={() => query.refetch()}>Try again</Button>
      </p>
    );
  }
  if (query.data && emptyText) return <p className="ec-search__status">{emptyText}</p>;
  return null;
}

function tradeDate(iso, market) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(market === "Indian_Market" ? "en-IN" : "en-US", { day: "numeric", month: "short", year: "numeric" });
}

export default function GlobalSearch({ open, onClose }) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef(null);
  const { currentMarket } = useMarket();
  const market = currentMarket === MARKETS.INDIAN_MARKET ? "Indian_Market" : "Forex";
  const { entitlements } = useTrialStatus();
  const online = useNetworkStatus();
  const isNarrow = useIsNarrow(768);

  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState([]);

  // Fresh field every time it opens (reset during render when `open` flips).
  const [wasOpen, setWasOpen] = useState(false);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setActive(-1);
      setRecent(loadRecent());
    }
  }

  // Focus the field once the panel is on screen; the modal's focus trap
  // would otherwise land on Close. On phones, wait for the sheet's 250ms
  // slide-in to finish so the keyboard rises once, not mid-animation.
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), isNarrow ? 280 : 60);
    return () => clearTimeout(t);
  }, [open, isNarrow]);

  const trimmed = query.trim();
  const debounced = useDebounced(trimmed.slice(0, MAX_QUERY), DEBOUNCE_MS);
  // Emoji or symbols alone ("🚀", "(.*") never go to the server.
  const serverQ = debounced.length >= MIN_SERVER_CHARS && normalize(debounced) ? debounced : "";
  const serverOn = open && Boolean(serverQ) && online;

  const trades = useQuery({
    queryKey: ["search", "trades", market, serverQ],
    queryFn: ({ signal }) => searchTrades({ q: serverQ, market, limit: 5 }, signal),
    enabled: serverOn,
    staleTime: 30 * 1000,
    retry: false,
  });
  const help = useQuery({
    queryKey: ["search", "help", serverQ],
    queryFn: ({ signal }) => searchArticles({ q: serverQ, limit: 3 }, signal),
    enabled: serverOn,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const pages = useMemo(() => searchPages(trimmed, { market, entitlements }), [trimmed, market, entitlements]);
  const quick = useMemo(() => quickLinks({ market, entitlements }), [market, entitlements]);
  const tradeItems = useMemo(() => (serverOn && trades.data?.items) || [], [serverOn, trades.data]);
  const helpItems = useMemo(() => (serverOn && help.data?.items) || [], [serverOn, help.data]);
  const hasQuery = Boolean(normalize(trimmed));
  // Still waiting for the pause in typing counts as "searching", not "nothing found".
  const settling = serverQ !== trimmed.slice(0, MAX_QUERY) && trimmed.length >= MIN_SERVER_CHARS;

  // One flat list in screen order, so ↑/↓ and Enter walk every result.
  const options = useMemo(() => {
    if (!hasQuery) return quick.map((p) => ({ key: `quick-${p.id}`, href: p.href }));
    return [
      ...pages.map((p) => ({ key: `page-${p.id}`, href: p.href })),
      ...tradeItems.map((t) => ({ key: `trade-${t.id}`, href: getTradeDetailUrl(t.id, t.market) })),
      ...helpItems.map((a) => ({ key: `help-${a.slug}`, href: `/support/article?slug=${encodeURIComponent(a.slug)}` })),
    ];
  }, [hasQuery, quick, pages, tradeItems, helpItems]);

  // New text or new results: nothing is highlighted until ↑/↓ is pressed.
  const resultsKey = `${trimmed}|${options.length}`;
  const [shownKey, setShownKey] = useState(resultsKey);
  if (shownKey !== resultsKey) {
    setShownKey(resultsKey);
    setActive(-1);
  }

  const optionId = (key) => `${listId}-${key}`;
  const indexOf = (key) => options.findIndex((o) => o.key === key);

  const go = (href) => {
    if (!href) return;
    if (trimmed.length >= MIN_SERVER_CHARS) setRecent(saveRecent(trimmed));
    onClose();
    router.push(href);
  };

  const onKeyDown = (e) => {
    if (e.nativeEvent?.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!options.length) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === "Enter") {
      const target = options[active] || (hasQuery ? options[0] : null);
      if (target) {
        e.preventDefault();
        go(target.href);
      }
    }
  };

  const rowProps = (key, href) => {
    const index = indexOf(key);
    return {
      id: optionId(key),
      href,
      role: "option",
      "aria-selected": index === active,
      className: `ec-search__row${index === active ? " is-active" : ""}`,
      onClick: (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // new tab: leave it to the browser
        e.preventDefault();
        go(href);
      },
      onMouseEnter: () => setActive(index),
    };
  };

  const serverDone = !serverOn || (!trades.isFetching && !help.isFetching && !settling);
  const nothingFound = hasQuery && pages.length === 0 && tradeItems.length === 0 && helpItems.length === 0
    && serverDone && !trades.isError && !help.isError;
  const resultCount = options.length;

  const renderPage = (p, prefix) => (
    <li key={`${prefix}-${p.id}`} role="presentation">
      <Link {...rowProps(`${prefix}-${p.id}`, p.href)}>
        <span className="ec-search__icon" aria-hidden="true"><FileText size={16} /></span>
        <span className="ec-search__text">
          <span className="ec-search__title">
            <Highlight text={p.title} query={prefix === "page" ? trimmed : ""} />
            {p.locked && p.tierLabel && (
              <Badge className="ec-search__plan" icon={<Lock size={12} aria-hidden="true" />} aria-label={`Part of ${p.tierLabel}`}>
                {p.tierLabel}
              </Badge>
            )}
          </span>
          <span className="ec-search__sub">{p.description}</span>
        </span>
        <ChevronRight size={16} className="ec-search__chev" aria-hidden="true" />
      </Link>
    </li>
  );

  return (
    <ResponsiveModal open={open} onClose={onClose} title="Search" width={600} sheetHeight="100%">
      <div className="ec-search">
        <div className="ec-search__field">
          <Search size={18} className="ec-search__field-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="ec-search__input"
            placeholder="Search pages, trades and help"
            aria-label="Search pages, trades and help"
            role="combobox"
            aria-expanded={resultCount > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 && options[active] ? optionId(options[active].key) : undefined}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={MAX_QUERY}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {query && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label="Clear search"
              icon={<X size={16} />}
              onClick={() => { setQuery(""); inputRef.current?.focus(); }}
            />
          )}
        </div>

        {!online && (
          <p className="ec-search__offline" role="status">
            <WifiOff size={14} aria-hidden="true" /> You&apos;re offline. Showing pages only.
          </p>
        )}

        <p className="ec-search__sr" aria-live="polite">
          {hasQuery && serverDone ? `${resultCount} ${resultCount === 1 ? "result" : "results"}` : ""}
        </p>

        <div id={listId} role="listbox" aria-label="Search results" className="ec-search__results">
          {!hasQuery && (
            <>
              {recent.length > 0 && (
                <section className="ec-search__group" aria-label="Recent searches">
                  <div className="ec-search__group-head">
                    <h3 className="ec-search__group-title">Recent</h3>
                    <Button variant="ghost" size="sm" onClick={() => setRecent(clearRecent())}>Clear</Button>
                  </div>
                  <div className="ec-search__chips">
                    {recent.map((r) => (
                      <Button key={r} variant="secondary" size="sm" icon={<Clock size={14} />} onClick={() => { setQuery(r); inputRef.current?.focus(); }}>
                        {r}
                      </Button>
                    ))}
                  </div>
                </section>
              )}
              <section className="ec-search__group" aria-label="Go to">
                <h3 className="ec-search__group-title">Go to</h3>
                <ul className="ec-search__list" role="presentation">{quick.map((p) => renderPage(p, "quick"))}</ul>
              </section>
            </>
          )}

          {hasQuery && pages.length > 0 && (
            <section className="ec-search__group" aria-label="Pages">
              <h3 className="ec-search__group-title">Pages</h3>
              <ul className="ec-search__list" role="presentation">{pages.map((p) => renderPage(p, "page"))}</ul>
            </section>
          )}

          {hasQuery && serverOn && (
            <section className="ec-search__group" aria-label="Trades">
              <h3 className="ec-search__group-title">
                Trades · {market === "Indian_Market" ? "Indian market" : "Forex"}
              </h3>
              {tradeItems.length > 0 ? (
                <ul className="ec-search__list" role="presentation">
                  {tradeItems.map((t) => {
                    const href = getTradeDetailUrl(t.id, t.market);
                    const date = tradeDate(t.date, t.market);
                    const why = t.matchedOn && MATCH_LABEL[t.matchedOn.field] ? `${MATCH_LABEL[t.matchedOn.field]}: ${t.matchedOn.value}` : t.setup;
                    return (
                      <li key={t.id} role="presentation">
                        <Link {...rowProps(`trade-${t.id}`, href)}>
                          <span className="ec-search__text">
                            <span className="ec-search__title">
                              <Highlight text={t.symbol || "Trade"} query={trimmed} />
                              {t.side && <span className="ec-search__side">{t.side === "SELL" ? "Sell" : "Buy"}</span>}
                            </span>
                            <span className="ec-search__sub">{[date, why].filter(Boolean).join(" · ")}</span>
                          </span>
                          {t.profit != null && (
                            <Money value={t.profit} currency={t.market === "Indian_Market" ? "INR" : "USD"} signed className="ec-search__pnl" />
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <GroupStatus query={trades} emptyText={settling ? null : "No trades match."} />
              )}
              {trades.data?.hasMore && (
                <Link href={getTradesUrl(market)} className="ec-search__more" onClick={(e) => { e.preventDefault(); go(getTradesUrl(market)); }}>
                  See all in Journal →
                </Link>
              )}
            </section>
          )}

          {hasQuery && serverOn && (helpItems.length > 0 || help.isError || help.isFetching) && (
            <section className="ec-search__group" aria-label="Help">
              <h3 className="ec-search__group-title">Help</h3>
              {helpItems.length > 0 ? (
                <ul className="ec-search__list" role="presentation">
                  {helpItems.map((a) => (
                    <li key={a.slug} role="presentation">
                      <Link {...rowProps(`help-${a.slug}`, `/support/article?slug=${encodeURIComponent(a.slug)}`)}>
                        <span className="ec-search__icon" aria-hidden="true"><BookOpen size={16} /></span>
                        <span className="ec-search__text">
                          <span className="ec-search__title"><Highlight text={a.title} query={trimmed} /></span>
                          {a.excerpt && <span className="ec-search__sub">{a.excerpt}</span>}
                        </span>
                        <ChevronRight size={16} className="ec-search__chev" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <GroupStatus query={help} />
              )}
            </section>
          )}

          {nothingFound && (
            <EmptyState
              icon={<Search size={22} />}
              title={`No matches for "${trimmed.slice(0, 40)}"`}
              body="Try a shorter word, a symbol like EURUSD or NIFTY, or a page name."
              action={
                <>
                  <Button as={Link} href="/support" variant="secondary" icon={<BookOpen size={16} />} onClick={onClose}>Open Help</Button>
                  <Button as={Link} href="/coach" variant="ghost" icon={<MessageCircle size={16} />} onClick={onClose}>Ask Coach</Button>
                </>
              }
            />
          )}
        </div>
      </div>
    </ResponsiveModal>
  );
}
