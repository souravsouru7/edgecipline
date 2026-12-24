"use client";

import Link from "next/link";

// The 1% risk mission works out risk % from the trader's account size. Until
// that is set nothing can be counted, so say so where the mission is.
export default function SetupNeeded({ needed }) {
  if (needed !== "account_size") return null;
  return (
    <p className="ec-mission__setup">
      <span>Add your account size to track this.</span>
      <Link href="/settings/trading-limits" className="ec-mission__setup-link ec-focusable">Trading limits →</Link>
    </p>
  );
}
