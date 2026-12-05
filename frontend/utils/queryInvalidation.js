const TRADE_DEPENDENT_QUERY_KEYS = [
  ["trades"],
  ["dashboard"],
  ["reflection"],
  ["analytics"],
  ["tradingDNA"],
  ["psychologyTimeline"],
  ["discipline"],
  ["patterns"],
  ["aiCoach"],
  ["coachFeed"],
  ["indian-intelligence"],
  ["weeklyReports"],
  ["reports"],
  // Mind Score card/page: every journal write can move it.
  ["mindProgress"],
  // Missions and the 30-Day Discipline Programme count saved trades.
  ["missions"],
];

const TRADE_QUERY_FRESHNESS_OPTIONS = Object.freeze({
  staleTime: 0,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
});

function invalidateQueryKeys(queryClient, queryKeys) {
  if (!queryClient) return [];

  return queryKeys.map((queryKey) =>
    queryClient.invalidateQueries({ queryKey, exact: false })
  );
}

// A plan change can unlock (or lock) almost any screen — the Pre-market plan,
// reports, the dashboard — and several of those cache for 30 minutes or sit in
// the persisted cache. After a purchase or restore, mark everything stale:
// visible screens refetch now, the rest when next shown.
export function invalidatePlanDependentQueries(queryClient) {
  if (!queryClient) return undefined;
  return queryClient.invalidateQueries();
}

export function invalidateTradeDependentQueries(queryClient) {
  return invalidateQueryKeys(queryClient, TRADE_DEPENDENT_QUERY_KEYS);
}

export function invalidateSetupDependentQueries(queryClient) {
  return invalidateQueryKeys(queryClient, [
    ["setups"],
    ...TRADE_DEPENDENT_QUERY_KEYS,
  ]);
}

export { TRADE_DEPENDENT_QUERY_KEYS, TRADE_QUERY_FRESHNESS_OPTIONS };
