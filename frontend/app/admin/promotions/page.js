"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import {
  getPromotionOverview,
  getPromotionCampaigns,
  createPromotionCampaign,
  updatePromotionCampaign,
  getPromotionCoupons,
  createPromotionCoupon,
  updatePromotionCoupon,
  getPromotionInfluencers,
  createPromotionInfluencer,
  updatePromotionInfluencer,
  getPromotionRedemptions,
} from "@/services/adminApi";
import {
  Badge, Button, Card, Chip, ChipGroup, EmptyState, ErrorState, Field, Input, ResponsiveModal,
  SegmentedControl, Select, Spinner, Switch,
} from "@/features/shared/components/ui";
import { useUnsavedChangesGuard } from "@/features/trade/form/useUnsavedChangesGuard";
import {
  CAMPAIGN_STATUSES, CAMPAIGN_TYPES, EMPTY_CAMPAIGN, EMPTY_COUPON, PLANS,
  couponPayload, couponToForm, describeDiscount, describeRules, fieldErrorsFrom, formatWindow,
  fromLocalInput, isDirty, labelFor, planLabel, validateCoupon,
} from "./couponForm.mjs";
import "./promotions.css";

/* Admin › Promotions: campaigns, coupons, influencer links and who used them.
   Coupons can be limited to Starter, Pro or Elite (monthly). */

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "campaigns", label: "Campaigns" },
  { value: "coupons", label: "Coupons" },
  { value: "influencers", label: "Influencers" },
  { value: "redemptions", label: "Redemptions" },
];

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

// Move to the first field with an error so the admin sees why nothing saved.
function focusFirstError(container) {
  const el = container?.querySelector('[aria-invalid="true"]');
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.focus({ preventScroll: true });
}

export default function AdminPromotionsPage() {
  const router = useRouter();
  const [overview, setOverview] = useState(null);
  const [campaigns, setCampaigns] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [influencers, setInfluencers] = useState([]);
  const [redemptions, setRedemptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState("overview");

  const [campaignForm, setCampaignForm] = useState(EMPTY_CAMPAIGN);
  const [campaignErrors, setCampaignErrors] = useState({});
  const [couponForm, setCouponForm] = useState(EMPTY_COUPON);
  const [couponErrors, setCouponErrors] = useState({});
  const [editing, setEditing] = useState(null); // { coupon, form, initial, hadOldPlans }
  const [editErrors, setEditErrors] = useState({});
  const [influencerForm, setInfluencerForm] = useState({ name: "", slug: "" });
  const [influencerErrors, setInfluencerErrors] = useState({});
  const [saving, setSaving] = useState("");

  const campaignRef = useRef(null);
  const couponRef = useRef(null);
  const editRef = useRef(null);
  const influencerRef = useRef(null);

  const reload = useCallback(async () => {
    try {
      const [ov, camps, coups, infs, reds] = await Promise.all([
        getPromotionOverview(),
        getPromotionCampaigns(),
        getPromotionCoupons(),
        getPromotionInfluencers(),
        getPromotionRedemptions(),
      ]);
      setOverview(ov);
      setCampaigns(camps?.campaigns || []);
      setCoupons(coups?.coupons || []);
      setInfluencers(infs?.influencers || []);
      setRedemptions(reds?.redemptions || []);
      setLoadError("");
    } catch (err) {
      setLoadError(err.message || "Couldn't load promotions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // Unsaved-changes guard across every form on the page.
  const dirty =
    isDirty(campaignForm, EMPTY_CAMPAIGN) ||
    isDirty({ ...couponForm, campaignId: "" }, EMPTY_COUPON) ||
    Boolean(editing && isDirty(editing.form, editing.initial)) ||
    Boolean(influencerForm.name || influencerForm.slug);
  const confirmLeave = useUnsavedChangesGuard(dirty);

  // Status toggles and other one-click changes report through `error`.
  const mutate = async (fn) => {
    try {
      setError("");
      await fn();
      await reload();
    } catch (err) {
      setError(err.message || "That didn't save. Try again.");
    }
  };

  // A form save: inline field errors from the API, else the banner.
  const submit = async ({ key, run, setErrors, ref }) => {
    setSaving(key);
    setError("");
    try {
      await run();
      setErrors({});
      await reload();
      return true;
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      if (Object.keys(fields).length) {
        setErrors(fields);
        requestAnimationFrame(() => focusFirstError(ref.current));
      } else {
        setError(err.message || "That didn't save. Try again.");
      }
      return false;
    } finally {
      setSaving("");
    }
  };

  const onCreateCampaign = async (e) => {
    e.preventDefault();
    const errors = {};
    if (!campaignForm.name.trim()) errors.name = "Enter a campaign name";
    const start = fromLocalInput(campaignForm.startsAt);
    const end = fromLocalInput(campaignForm.endsAt);
    if (start && end && new Date(start) >= new Date(end)) errors.endsAt = "End must be after the start";
    setCampaignErrors(errors);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() => focusFirstError(campaignRef.current));
      return;
    }
    const ok = await submit({
      key: "campaign",
      ref: campaignRef,
      setErrors: setCampaignErrors,
      run: () =>
        createPromotionCampaign({
          name: campaignForm.name.trim(),
          type: campaignForm.type,
          status: campaignForm.status,
          startsAt: start,
          endsAt: end,
          influencerId: campaignForm.influencerId || undefined,
        }),
    });
    if (ok) setCampaignForm(EMPTY_CAMPAIGN);
  };

  const onCreateCoupon = async (e) => {
    e.preventDefault();
    const errors = validateCoupon(couponForm);
    setCouponErrors(errors);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() => focusFirstError(couponRef.current));
      return;
    }
    const ok = await submit({
      key: "coupon",
      ref: couponRef,
      setErrors: setCouponErrors,
      run: () => createPromotionCoupon(couponPayload(couponForm)),
    });
    // Keep the campaign: coupons are usually made in batches for one campaign.
    if (ok) setCouponForm({ ...EMPTY_COUPON, campaignId: couponForm.campaignId });
  };

  const openEdit = (coupon) => {
    const { form, hadOldPlans } = couponToForm(coupon);
    setEditErrors({});
    setEditing({ coupon, form, initial: form, hadOldPlans });
  };

  const closeEdit = () => {
    if (editing && isDirty(editing.form, editing.initial) && !confirmLeave()) return;
    setEditing(null);
    setEditErrors({});
  };

  const onSaveEdit = async (e) => {
    e.preventDefault();
    const { coupon, form } = editing;
    const errors = validateCoupon(form, { existing: coupon });
    setEditErrors(errors);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() => focusFirstError(editRef.current));
      return;
    }
    const body = couponPayload(form, { forUpdate: true });
    // A used coupon can't be renamed; don't send an unchanged code.
    if (body.code === (coupon.codeDisplay || coupon.codeNormalized)) delete body.code;
    const ok = await submit({
      key: "edit",
      ref: editRef,
      setErrors: setEditErrors,
      run: () => updatePromotionCoupon(coupon._id, body),
    });
    if (ok) setEditing(null);
  };

  const onCreateInfluencer = async (e) => {
    e.preventDefault();
    if (!influencerForm.name.trim()) {
      setInfluencerErrors({ name: "Enter a name" });
      requestAnimationFrame(() => focusFirstError(influencerRef.current));
      return;
    }
    const ok = await submit({
      key: "influencer",
      ref: influencerRef,
      setErrors: setInfluencerErrors,
      run: () =>
        createPromotionInfluencer({
          name: influencerForm.name.trim(),
          slug: influencerForm.slug.trim() || undefined,
        }),
    });
    if (ok) setInfluencerForm({ name: "", slug: "" });
  };

  const byPlan = useMemo(() => (Array.isArray(overview?.byPlan) ? overview.byPlan : []), [overview]);

  return (
    <div className="promo">
      <header className="promo__bar">
        <Button
          variant="ghost"
          iconOnly
          aria-label="Back to dashboard"
          icon={<ArrowLeft size={20} />}
          onClick={() => confirmLeave() && router.push("/admin/dashboard")}
        />
        <div>
          <h1 className="promo__title">Promotions</h1>
          <p className="promo__sub">Campaigns, coupons and influencer links</p>
        </div>
      </header>

      <main className="promo__main">
        <div className="promo__tabs">
          <SegmentedControl mode="tabs" label="Promotions sections" options={TABS} value={tab} onChange={setTab} />
        </div>

        {error && <p className="promo__alert" role="alert">{error}</p>}

        {loading ? (
          <Card><Spinner /></Card>
        ) : loadError ? (
          <Card>
            <ErrorState title="Couldn't load promotions" body={loadError} onRetry={() => { setLoading(true); reload(); }} />
          </Card>
        ) : (
          <>
            {tab === "overview" && (
              <section className="promo__section" aria-label="Overview">
                <Card>
                  <div className="promo__hero">
                    <span className="promo__hero-label">Revenue from coupon sales</span>
                    <span className="promo__hero-amount">{rupees(overview?.revenue)}</span>
                    <span className="promo__hero-line">{rupees(overview?.discountAmount)} given as discount</span>
                  </div>
                  <dl className="promo__stats">
                    <Stat label="Campaigns" value={overview?.totalCampaigns} />
                    <Stat label="Active campaigns" value={overview?.activeCampaigns} />
                    <Stat label="Coupon uses" value={overview?.totalCouponUsage} />
                    <Stat label="Paying users" value={overview?.paidConversions} />
                    <Stat label="Referral visits" value={overview?.referralTouches} />
                    <Stat
                      label="Visit → paid"
                      value={overview?.conversionRate != null ? `${(overview.conversionRate * 100).toFixed(1)}%` : "—"}
                    />
                  </dl>
                </Card>
                <Card>
                  <h2 className="promo__section-title">By plan</h2>
                  <Table
                    headers={["Plan", "Uses", "Revenue", "Discount"]}
                    numeric={[1, 2, 3]}
                    empty="No coupon sales yet."
                    rows={byPlan.map((row) => [
                      planLabel(row.planType),
                      row.redemptions,
                      rupees(row.revenue),
                      rupees(row.discount),
                    ])}
                  />
                </Card>
              </section>
            )}

            {tab === "campaigns" && (
              <section className="promo__section" aria-label="Campaigns">
                <Card>
                  <h2 className="promo__section-title">New campaign</h2>
                  <form ref={campaignRef} onSubmit={onCreateCampaign} noValidate>
                    <div className="promo__grid">
                      <Field label="Name" required error={campaignErrors.name}>
                        <Input value={campaignForm.name} onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} />
                      </Field>
                      <Field label="Type" required>
                        <Select value={campaignForm.type} onChange={(e) => setCampaignForm({ ...campaignForm, type: e.target.value })}>
                          {CAMPAIGN_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </Select>
                      </Field>
                      <Field label="Status" required>
                        <Select value={campaignForm.status} onChange={(e) => setCampaignForm({ ...campaignForm, status: e.target.value })}>
                          {CAMPAIGN_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </Select>
                      </Field>
                      <Field label="Influencer">
                        <Select value={campaignForm.influencerId} onChange={(e) => setCampaignForm({ ...campaignForm, influencerId: e.target.value })}>
                          <option value="">None</option>
                          {influencers.map((i) => <option key={i._id} value={i._id}>{i.name}</option>)}
                        </Select>
                      </Field>
                      <Field label="Starts" hint="Blank = now" error={campaignErrors.startsAt}>
                        <Input type="datetime-local" value={campaignForm.startsAt} onChange={(e) => setCampaignForm({ ...campaignForm, startsAt: e.target.value })} />
                      </Field>
                      <Field label="Ends" hint="Blank = never" error={campaignErrors.endsAt}>
                        <Input type="datetime-local" value={campaignForm.endsAt} onChange={(e) => setCampaignForm({ ...campaignForm, endsAt: e.target.value })} />
                      </Field>
                    </div>
                    <div className="promo__actions">
                      <Button type="submit" icon={<Plus size={16} />} loading={saving === "campaign"}>Create campaign</Button>
                    </div>
                  </form>
                </Card>
                <Card>
                  <Table
                    headers={["Name", "Type", "Status", "Runs", "Influencer"]}
                    empty="No campaigns yet. Create one above, then add coupons to it."
                    rows={campaigns.map((c) => [
                      c.name,
                      labelFor(CAMPAIGN_TYPES, c.type),
                      <Select
                        key={`${c._id}-status`}
                        className="promo__inline-select"
                        aria-label={`Status of ${c.name}`}
                        value={c.status}
                        onChange={(e) => mutate(() => updatePromotionCampaign(c._id, { status: e.target.value }))}
                      >
                        {CAMPAIGN_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </Select>,
                      <span key={`${c._id}-window`} className="promo__nowrap">{formatWindow(c.startsAt, c.endsAt)}</span>,
                      c.influencer?.name || <span key={`${c._id}-inf`} className="promo__muted">None</span>,
                    ])}
                  />
                </Card>
              </section>
            )}

            {tab === "coupons" && (
              <section className="promo__section" aria-label="Coupons">
                <Card>
                  <h2 className="promo__section-title">New coupon</h2>
                  {campaigns.length === 0 ? (
                    <EmptyState
                      title="Create a campaign first"
                      body="Every coupon belongs to a campaign, so its sales show up together."
                      action={<Button variant="secondary" onClick={() => setTab("campaigns")}>Go to campaigns</Button>}
                    />
                  ) : (
                    <form ref={couponRef} onSubmit={onCreateCoupon} noValidate>
                      <CouponFields form={couponForm} onChange={setCouponForm} errors={couponErrors} campaigns={campaigns} />
                      <div className="promo__actions">
                        <Button type="submit" icon={<Plus size={16} />} loading={saving === "coupon"}>Create coupon</Button>
                      </div>
                    </form>
                  )}
                </Card>
                <Card>
                  <Table
                    headers={["Code", "Campaign", "Discount", "Valid", "Uses", "Rules", "Status", ""]}
                    empty="No coupons yet."
                    rows={coupons.map((c) => [
                      <span key={`${c._id}-code`} className="promo__code">{c.codeDisplay || c.codeNormalized}</span>,
                      c.campaign?.name || "—",
                      <span key={`${c._id}-disc`} className="promo__nowrap">{describeDiscount(c)}</span>,
                      <span key={`${c._id}-win`} className="promo__nowrap">{formatWindow(c.startsAt, c.expiresAt)}</span>,
                      <span key={`${c._id}-uses`} className="promo__nowrap">
                        {c.redemptionCount || 0}
                        {c.maxRedemptions ? ` of ${c.maxRedemptions}` : ""}
                        {c.reservedCount > 0 && <span className="promo__muted"> (+{c.reservedCount} paying now)</span>}
                      </span>,
                      describeRules(c),
                      <Badge key={`${c._id}-st`} tone={c.status === "active" ? "accent" : "neutral"}>
                        {c.status === "active" ? "Active" : "Off"}
                      </Badge>,
                      <div key={`${c._id}-act`} className="promo__row-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`${c.status === "active" ? "Turn off" : "Turn on"} ${c.codeDisplay || c.codeNormalized}`}
                          onClick={() =>
                            mutate(() => updatePromotionCoupon(c._id, { status: c.status === "active" ? "disabled" : "active" }))
                          }
                        >
                          {c.status === "active" ? "Turn off" : "Turn on"}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Edit ${c.codeDisplay || c.codeNormalized}`}
                          onClick={() => openEdit(c)}
                        >
                          Edit
                        </Button>
                      </div>,
                    ])}
                  />
                </Card>
              </section>
            )}

            {tab === "influencers" && (
              <section className="promo__section" aria-label="Influencers">
                <Card>
                  <h2 className="promo__section-title">New influencer</h2>
                  <form ref={influencerRef} onSubmit={onCreateInfluencer} noValidate>
                    <div className="promo__grid">
                      <Field label="Name" required error={influencerErrors.name}>
                        <Input value={influencerForm.name} onChange={(e) => setInfluencerForm({ ...influencerForm, name: e.target.value })} />
                      </Field>
                      <Field label="Link name" hint="Used in ?ref= links. Blank = made from the name." error={influencerErrors.slug}>
                        <Input value={influencerForm.slug} onChange={(e) => setInfluencerForm({ ...influencerForm, slug: e.target.value })} />
                      </Field>
                    </div>
                    <div className="promo__actions">
                      <Button type="submit" icon={<Plus size={16} />} loading={saving === "influencer"}>Add influencer</Button>
                    </div>
                  </form>
                </Card>
                <Card>
                  <Table
                    headers={["Name", "Link name", "Status", ""]}
                    empty="No influencers yet."
                    rows={influencers.map((i) => [
                      i.name,
                      <span key={`${i._id}-slug`} className="promo__code">{i.slug}</span>,
                      <Badge key={`${i._id}-st`} tone={i.status === "active" ? "accent" : "neutral"}>
                        {i.status === "active" ? "Active" : "Off"}
                      </Badge>,
                      <div key={`${i._id}-act`} className="promo__row-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`${i.status === "active" ? "Turn off" : "Turn on"} ${i.name}`}
                          onClick={() =>
                            mutate(() => updatePromotionInfluencer(i._id, { status: i.status === "active" ? "inactive" : "active" }))
                          }
                        >
                          {i.status === "active" ? "Turn off" : "Turn on"}
                        </Button>
                      </div>,
                    ])}
                  />
                </Card>
              </section>
            )}

            {tab === "redemptions" && (
              <section className="promo__section" aria-label="Redemptions">
                <Card>
                  <Table
                    headers={["When", "User", "Code", "Plan", "Paid", "Discount"]}
                    numeric={[4, 5]}
                    empty="No one has used a coupon yet."
                    rows={redemptions.map((r) => [
                      <span key={`${r._id}-when`} className="promo__nowrap">
                        {r.createdAt ? new Date(r.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—"}
                      </span>,
                      r.user?.email || "—",
                      <span key={`${r._id}-code`} className="promo__code">{r.codeUsed || r.coupon?.codeDisplay || "—"}</span>,
                      planLabel(r.planType),
                      rupees(r.chargedAmount),
                      rupees(r.discountAmount),
                    ])}
                  />
                </Card>
              </section>
            )}
          </>
        )}
      </main>

      <ResponsiveModal
        open={Boolean(editing)}
        onClose={closeEdit}
        title={editing ? `Edit ${editing.coupon.codeDisplay || editing.coupon.codeNormalized}` : "Edit coupon"}
        width={720}
      >
        {editing && (
          <form ref={editRef} onSubmit={onSaveEdit} noValidate>
            {editing.hadOldPlans && (
              <p className="promo__note">
                This coupon was limited to old plans. Those now count as Pro. Check the plans before saving.
              </p>
            )}
            <CouponFields
              form={editing.form}
              onChange={(form) => setEditing((prev) => ({ ...prev, form }))}
              errors={editErrors}
              campaigns={campaigns}
              lockCode={(editing.coupon.redemptionCount || 0) > 0}
            />
            <div className="promo__actions">
              <Button type="submit" loading={saving === "edit"}>Save changes</Button>
              <Button variant="secondary" onClick={closeEdit}>Cancel</Button>
            </div>
          </form>
        )}
      </ResponsiveModal>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="promo__stat">
      <dt>{label}</dt>
      <dd>{value ?? "—"}</dd>
    </div>
  );
}

// Every rule the API enforces, with the same messages under each field.
function CouponFields({ form, onChange, errors, campaigns, lockCode = false }) {
  const set = (patch) => onChange({ ...form, ...patch });
  const togglePlan = (key) =>
    set({
      applicablePlanTypes: form.applicablePlanTypes.includes(key)
        ? form.applicablePlanTypes.filter((p) => p !== key)
        : [...form.applicablePlanTypes, key],
    });
  const percent = form.discountType === "percent";

  return (
    <div className="promo__grid">
      <Field
        label="Code"
        required
        error={errors.code}
        hint={lockCode ? "Already used, so the code can't change" : "Letters and numbers. Saved in capitals."}
      >
        <Input mono value={form.code} disabled={lockCode} maxLength={32} autoCapitalize="characters" onChange={(e) => set({ code: e.target.value })} />
      </Field>
      <Field label="Campaign" required error={errors.campaignId}>
        <Select value={form.campaignId} onChange={(e) => set({ campaignId: e.target.value })}>
          <option value="">Pick a campaign</option>
          {campaigns.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </Select>
      </Field>
      <Field label="Discount type" required error={errors.discountType}>
        <Select value={form.discountType} onChange={(e) => set({ discountType: e.target.value })}>
          <option value="percent">Percent off</option>
          <option value="fixed">Rupees off</option>
        </Select>
      </Field>
      <Field
        label={percent ? "Percent off" : "Rupees off"}
        required
        error={errors.discountValue}
        hint={percent ? "1 to 99" : "Whole rupees, less than the cheapest plan"}
      >
        <Input mono type="number" inputMode="decimal" min="1" max={percent ? 99 : undefined} step={percent ? "0.01" : "1"} value={form.discountValue} onChange={(e) => set({ discountValue: e.target.value })} />
      </Field>
      <Field label="Starts" hint="Blank = now" error={errors.startsAt}>
        <Input type="datetime-local" value={form.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
      </Field>
      <Field label="Expires" hint="Blank = never" error={errors.expiresAt}>
        <Input type="datetime-local" value={form.expiresAt} onChange={(e) => set({ expiresAt: e.target.value })} />
      </Field>
      <Field label="Total uses" hint="Blank = no limit" error={errors.maxRedemptions}>
        <Input mono type="number" inputMode="decimal" min="1" step="1" value={form.maxRedemptions} onChange={(e) => set({ maxRedemptions: e.target.value })} />
      </Field>
      <Field label="Uses per user" hint="Usually 1" error={errors.maxPerUser}>
        <Input mono type="number" inputMode="decimal" min="1" step="1" value={form.maxPerUser} onChange={(e) => set({ maxPerUser: e.target.value })} />
      </Field>
      <Field label="Lowest plan price ₹" hint="Only plans at this price or above" error={errors.minAmount}>
        <Input mono type="number" inputMode="decimal" min="0" step="1" value={form.minAmount} onChange={(e) => set({ minAmount: e.target.value })} />
      </Field>
      <div className="promo__wide">
        <Field label="Plans" hint="None picked = all plans" error={errors.applicablePlanTypes}>
          <ChipGroup label="Plans this coupon works on">
            {PLANS.map((p) => (
              <Chip key={p.key} pressed={form.applicablePlanTypes.includes(p.key)} onClick={() => togglePlan(p.key)}>
                {p.label} <span className="promo__plan-price">· ₹{p.price}/mo</span>
              </Chip>
            ))}
          </ChipGroup>
        </Field>
      </div>
      <div className="promo__wide promo__switches">
        <Switch
          label="First-time payers only"
          hint="Only people who have never paid before"
          checked={form.firstTimePayerOnly}
          onChange={(v) => set({ firstTimePayerOnly: v })}
        />
        <Switch
          label="Not for anyone on a paid plan"
          hint="Blocks current Starter, Pro and Elite payers, from the web or the app stores"
          checked={form.excludeActiveSubscribers}
          onChange={(v) => set({ excludeActiveSubscribers: v })}
        />
        <Switch
          label="New buyers and upgrades only"
          hint="Blocks renewing the same plan; moving up a plan still works"
          checked={form.newPurchaseOnly}
          disabled={form.excludeActiveSubscribers}
          onChange={(v) => set({ newPurchaseOnly: v })}
        />
      </div>
    </div>
  );
}

function Table({ headers, rows, empty, numeric = [] }) {
  if (!rows.length) return <EmptyState title={empty} />;
  return (
    <div className="promo__table-wrap">
      <table className="promo__table">
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={h || `col-${i}`} scope="col" className={numeric.includes(i) ? "promo__num" : undefined}>
                {h || <span className="ec-sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className={numeric.includes(j) ? "promo__num" : undefined}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
