"use strict";

// Accounts created before `accountStatus` existed have no value at all; treat
// those as active. Anything other than "active" (e.g. "deleting", "disabled")
// is not.
function isAccountActive(user) {
  return !user?.accountStatus || user.accountStatus === "active";
}

// Blocked by an admin: disabled, but not because the user is deleting their
// account (deletion also disables, with pendingDeletion set).
function isAccountBlocked(user) {
  return user?.accountStatus === "disabled" && !user?.pendingDeletion;
}

module.exports = { isAccountActive, isAccountBlocked };
