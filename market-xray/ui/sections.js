// Evidence-section builders shared by the slice 2 detail (ui/model.js) and the slice 4
// live lookup (ui/live-model.js), so both say exactly the same about the same records.
// Moved verbatim from ui/model.js; the only changes are that a context may have no
// primary record (`primary: null`, the live lookup) and that kindForSection names the
// history kind. No DOM, no clock.
//
// The first parameter of every builder is a setup-like context: a SetupCandidate, or
// { evidence, related, provenance, primary: { recordId, selector? } | null }. The env is
// { asOf, asOfMs, policy, registry }.
import {
  ContractError, evidenceLabel, evidenceParts, statusParts, evidenceState, formatLevel,
  availabilityText, primaryLevel, chainId, resolveAsOf, unavailable, parseInstant, istDate,
  tickSizeOn, sourceConnectionFor,
} from '../src/index.js';
import { SEP, STATUS, MISSING_LABELS, formatRupees, formatQuantityText, formatCount, demoWith } from '../src/text.js';
import { COPY } from './copy.js';

// ---------------------------------------------------------------- helpers

export const joinSegments = (segments) => segments.map((s) => s.text).join(SEP);
export const segmentText = (parts, role) => parts.segments.find((s) => s.role === role)?.text ?? null;

/** Records and Unavailable values of one kind in a setup's evidence, in evidence order. */
export function evidenceOf(setup, kind) {
  return setup.evidence.filter((e) => e.kind === kind || (e.kind === 'Unavailable' && e.missingKind === kind));
}

/**
 * Typed absence for a kind the setup carries no evidence about. Never a source answer:
 * "source not connected" when no source for the kind is connected, else "not loaded".
 */
export function notLoaded(setup, kind, env) {
  const reason = sourceConnectionFor(kind, env.registry) === 'not_connected' ? 'not_connected' : 'not_loaded';
  return unavailable(kind, reason, { provenance: setup.provenance });
}

/**
 * Every known version of a reported event, from the setup's evidence and related lists,
 * once each by id (a revived setup holds separate copies of the same record).
 */
export function versionsFor(setup, report) {
  const out = [];
  for (const r of [...setup.evidence, ...setup.related]) {
    if (r.kind === 'InstitutionalActivity' && chainId(r) === chainId(report) && !out.some((o) => o.id === r.id)) out.push(r);
  }
  return out;
}

export function stateCtx(env, setup, record, selector) {
  const ctx = { asOf: env.asOf, policy: env.policy };
  if (record.kind === 'InstitutionalActivity') ctx.related = versionsFor(setup, record);
  if (selector !== undefined) ctx.selector = selector;
  return ctx;
}

/** Display status; a synthetic setup never shows a status without "Demo data". */
export function statusFor(env, setup, record, selector) {
  const parts = statusParts(record, stateCtx(env, setup, record, selector));
  if (setup.provenance === 'synthetic' && !parts.demo) return demoWith(parts.stateText);
  return parts.status;
}

/** State wording when the state is not current, otherwise an empty string. */
export function nonCurrentStateText(env, setup, record, selector) {
  const ctx = stateCtx(env, setup, record, selector);
  if (evidenceState(record, ctx).state === 'current') return '';
  return statusParts(record, ctx).stateText;
}

/**
 * Wording for an Unavailable value: the required availability text where SPEC.md defines
 * one for its kind and reason (it replaces the label), otherwise label and line.
 */
export function missingText(value, env) {
  try {
    return availabilityText(value, env.registry);
  } catch (error) {
    if (!(error instanceof ContractError) || error.code !== 'bad_enum') throw error;
    return `${evidenceLabel(value)}${SEP}${joinSegments(evidenceParts(value, {}).segments)}`;
  }
}

// ---------------------------------------------------------------- blocks shared by row and detail

/** The primary record, or undefined for a context without one (the live lookup). */
export function primaryRecord(setup) {
  if (setup.primary === null) return undefined;
  return setup.evidence.find((e) => e.id === setup.primary.recordId && e.kind !== 'Unavailable');
}

/**
 * The one record of a kind that the row and every detail section show: the primary
 * record when it is of that kind, else the first record, else the first Unavailable value.
 */
export function pick(setup, kind) {
  const primary = primaryRecord(setup);
  if (primary !== undefined && primary.kind === kind) return primary;
  const values = evidenceOf(setup, kind);
  return values.find((v) => v.kind === kind) ?? values[0];
}

export function nowBlock(setup, env) {
  const quote = pick(setup, 'Quote') ?? notLoaded(setup, 'Quote', env);
  if (quote.kind === 'Unavailable') {
    return { label: MISSING_LABELS.Quote, price: null, time: null, state: joinSegments(evidenceParts(quote, {}).segments) };
  }
  const parts = evidenceParts(quote, { asOf: env.asOf });
  if (segmentText(parts, 'price') === null) {
    return { label: parts.label, price: null, time: null, state: joinSegments(parts.segments) };
  }
  return { label: parts.label, price: segmentText(parts, 'price'), time: segmentText(parts, 'time'), state: nonCurrentStateText(env, setup, quote) };
}

// ---------------------------------------------------------------- detail sections

/** The latest version at asOf of each reported event in the setup's evidence. */
export function latestReports(setup, env) {
  const seen = new Set();
  const out = [];
  for (const report of evidenceOf(setup, 'InstitutionalActivity')) {
    if (report.kind !== 'InstitutionalActivity' || seen.has(chainId(report))) continue;
    seen.add(chainId(report));
    const latest = resolveAsOf(versionsFor(setup, report), chainId(report), env.asOf);
    if (latest !== null) out.push(latest);
  }
  return out;
}

export const kindForSection = Object.freeze({
  orders: 'LiquiditySnapshot', zones: 'ChartZone', reported: 'InstitutionalActivity', traded: 'VolumeProfile',
  volume: 'VolumeContext', futures: 'InstrumentContext', history: 'HistoricalMatchSet',
});

/** Evidence sections are titled with the slice 1 label for their kind; the rest use interface copy. */
export const titleFor = (key) => (key in kindForSection ? MISSING_LABELS[kindForSection[key]] : COPY.sections[key]);

export function missingSection(key, setup, env, values) {
  const value = values.find((v) => v.kind === 'Unavailable') ?? notLoaded(setup, kindForSection[key], env);
  // An absence in a synthetic setup is marked as demo data too, so "no match" never reads as a market fact.
  return { key, title: titleFor(key), missing: missingText(value, env), status: setup.provenance === 'synthetic' ? STATUS.demo : null };
}

export function ordersSection(setup, env) {
  const values = evidenceOf(setup, 'LiquiditySnapshot');
  const snapshot = pick(setup, 'LiquiditySnapshot');
  if (snapshot === undefined || snapshot.kind !== 'LiquiditySnapshot') return missingSection('orders', setup, env, values);
  // Show an order-count column only when the source gave counts; a level without one says so.
  const counts = [...snapshot.bids, ...snapshot.asks].some((level) => level.orderCount !== undefined);
  // Without a primary record (the live lookup) no level is marked and no selector applies.
  const primary = primaryRecord(setup);
  const primarySelector = primary !== undefined && snapshot === primary ? setup.primary.selector : undefined;
  const isPrimary = (side, index) => primarySelector !== undefined && primarySelector.side === side && primarySelector.index === index;
  const sides = ['ask', 'bid'].map((side) => {
    const levels = side === 'bid' ? snapshot.bids : snapshot.asks;
    const sideParts = evidenceParts(snapshot, { asOf: env.asOf, selector: { side, ...(levels.length > 0 ? { index: 0 } : {}) } });
    const rows = levels.map((level, index) => {
      const parts = evidenceParts(snapshot, { asOf: env.asOf, selector: { side, index } });
      return {
        price: formatLevel(primaryLevel(snapshot, { selector: { side, index } })),
        quantity: segmentText(parts, 'quantity'),
        orders: !counts ? null : level.orderCount === undefined ? COPY.orderCountMissing : COPY.orderCount(formatCount(level.orderCount)),
        primary: isPrimary(side, index),
        marker: isPrimary(side, index) ? COPY.primaryMarker : '',
      };
    });
    // Sell orders read from the highest price down, so the two sides meet at the spread.
    if (side === 'ask') rows.reverse();
    // Staleness belongs to the whole snapshot (the section status); truncation belongs to one side.
    const sideCtx = stateCtx(env, setup, snapshot, { side });
    const partial = evidenceState(snapshot, sideCtx).state === 'partial';
    return {
      side,
      title: sideParts.label,
      line: levels.length === 0 ? joinSegments(sideParts.segments) : '',
      state: partial ? statusParts(snapshot, sideCtx).stateText : '',
      rows,
    };
  });
  const anyParts = evidenceParts(snapshot, { asOf: env.asOf, selector: { side: 'bid', ...(snapshot.bids.length > 0 ? { index: 0 } : {}) } });
  return {
    key: 'orders', title: titleFor('orders'), status: statusFor(env, setup, snapshot),
    line: [anyParts.tag, segmentText(anyParts, 'time')].filter(Boolean).join(SEP), orderCounts: counts, sides,
  };
}

export function zonesSection(setup, env) {
  const values = evidenceOf(setup, 'ChartZone');
  const zones = values.filter((v) => v.kind === 'ChartZone');
  if (zones.length === 0) return missingSection('zones', setup, env, values);
  return {
    key: 'zones', title: titleFor('zones'),
    items: zones.map((zone) => {
      const parts = evidenceParts(zone, { asOf: env.asOf });
      const primary = zone === primaryRecord(setup);
      return { label: parts.label, price: formatLevel(primaryLevel(zone)), line: joinSegments(parts.segments), status: statusFor(env, setup, zone), primary, marker: primary ? COPY.primaryMarker : '' };
    }),
  };
}

export function reportedSection(setup, env) {
  const values = evidenceOf(setup, 'InstitutionalActivity');
  const latest = latestReports(setup, env);
  if (latest.length === 0) return missingSection('reported', setup, env, values);
  return {
    key: 'reported', title: titleFor('reported'),
    items: latest.map((report) => {
      const parts = evidenceParts(report, { asOf: env.asOf });
      const withdrawn = report.status === 'withdrawn';
      const earlier = versionsFor(setup, report)
        .filter((v) => v.sourceVersion < report.sourceVersion && parseInstant(v.availableAt) <= env.asOfMs)
        .sort((a, b) => b.sourceVersion - a.sourceVersion)
        .map((v) => ({
          text: [COPY.version(v.sourceVersion), COPY.quantity(formatQuantityText(v.quantity.value, v.quantity.unit))].join(SEP),
          status: statusFor(env, setup, v),
        }));
      return {
        label: parts.label,
        price: !withdrawn && report.price !== undefined ? formatLevel(primaryLevel(report)) : null,
        quantity: withdrawn ? null : COPY.quantity(formatQuantityText(report.quantity.value, report.quantity.unit)),
        line: joinSegments(parts.segments),
        status: statusFor(env, setup, report),
        version: COPY.version(report.sourceVersion),
        link: report.provenance === 'observed'
          ? { href: report.sourceLink, text: COPY.sourceLink, open: true }
          : { href: null, text: COPY.sourceLinkSynthetic(report.sourceLink), open: false },
        earlier,
        primary: report === primaryRecord(setup),
        marker: report === primaryRecord(setup) ? COPY.primaryMarker : '',
      };
    }),
  };
}

export function tradedSection(setup, env) {
  const values = evidenceOf(setup, 'VolumeProfile');
  const profiles = values.filter((v) => v.kind === 'VolumeProfile');
  if (profiles.length === 0) return missingSection('traded', setup, env, values);
  return {
    key: 'traded', title: titleFor('traded'),
    items: profiles.map((profile) => {
      const parts = evidenceParts(profile, { asOf: env.asOf });
      const scale = tickSizeOn(profile.instrument, istDate(parseInstant(profile.window.end))).scale;
      const unit = profile.coveredQuantity.unit;
      const most = profile.bins.reduce((max, b) => Math.max(max, b.quantity), 0);
      const bins = profile.bins.map((bin) => ({
        range: `${formatRupees(bin.low, scale)}–${formatRupees(bin.high, scale)}`,
        quantity: formatQuantityText(bin.quantity, unit),
        // Bar length in tenths of a percent of the largest bin: integer quantities only, never prices.
        share: most === 0 ? 0 : Math.round((bin.quantity * 1000) / most) / 10,
      })).reverse();
      return {
        label: parts.label,
        line: joinSegments(parts.segments),
        status: statusFor(env, setup, profile),
        covered: COPY.covered(formatCount(profile.coveredQuantity.value), formatQuantityText(profile.totalQuantity.value, unit)),
        allocation: profile.method === 'estimated' ? COPY.allocation(profile.allocationRule) : null,
        corrections: COPY.corrections(profile.correctionsNote),
        bins,
      };
    }),
  };
}

export function lineSection(key, kind, setup, env) {
  const values = evidenceOf(setup, kind);
  const record = pick(setup, kind);
  if (record === undefined || record.kind !== kind) return missingSection(key, setup, env, values);
  const parts = evidenceParts(record, { asOf: env.asOf });
  return { key, title: titleFor(key), items: [{ label: parts.label, line: joinSegments(parts.segments), status: statusFor(env, setup, record) }] };
}

/**
 * The six evidence sections of a stock, in detail order: Visible orders, Chart zone,
 * Reported activity, Traded volume, Volume and Futures context. Each says plainly when
 * its kind is missing.
 * @param {object} ctx a SetupCandidate or { evidence, related, provenance, primary: null }
 * @param {{ asOf: string, asOfMs: number, policy: object, registry: object }} env
 */
export function buildEvidenceSections(ctx, env) {
  return [
    ordersSection(ctx, env),
    zonesSection(ctx, env),
    reportedSection(ctx, env),
    tradedSection(ctx, env),
    lineSection('volume', 'VolumeContext', ctx, env),
    lineSection('futures', 'InstrumentContext', ctx, env),
  ];
}
