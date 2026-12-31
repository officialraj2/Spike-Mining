/**
 * New Year Double Bonus Promo Engine (1 Jan 2027 – 30 Jan 2027 IST)
 *
 * Rules:
 * - Level 1 Double Bonus ($20 -> $40): ONLY for NEW joinings activating inside
 *   [1 Jan 2027 00:00:00 IST, 30 Jan 2027 23:59:59.999 IST]. Must complete 10
 *   active direct partners within 72 hours of their own activation timestamp.
 * - Level 2 Double Bonus ($200 -> $400): ONLY for NEW joinings activating inside
 *   [1 Jan 2027 00:00:00 IST, 30 Jan 2027 23:59:59.999 IST]. Must reach 100
 *   active Level 2 partners on/before 30 Jan 2027 23:59:59.999 IST.
 * - Active-partner-only: Only partners with an active mining ring count.
 * - One-time claim per level, stored in the separate Milestone Ledger.
 */

export const DOUBLE_BONUS_PROMO_START_MS = Date.parse('2026-12-31T18:30:00.000Z'); // 1 Jan 2027, 00:00:00 IST
export const DOUBLE_BONUS_PROMO_END_MS = Date.parse('2027-01-30T18:29:59.999Z');   // 30 Jan 2027, 23:59:59.999 IST

export const L1_DOUBLE_WINDOW_MS = 72 * 60 * 60 * 1000;          // 72 hours
export const L2_DOUBLE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;     // 30 days

export const L1_BASE_REWARD = 20;
export const L1_DOUBLE_REWARD = 40;
export const L1_TARGET_DIRECTS = 10;

export const L2_BASE_REWARD = 200;
export const L2_DOUBLE_REWARD = 400;
export const L2_TARGET_TEAM = 100;

export type LevelDoubleBonusState =
  | 'disabled'
  | 'upcoming'
  | 'not_eligible_existing'
  | 'eligible'
  | 'qualified'
  | 'expired';

export interface LevelDoubleBonusInfo {
  level: 1 | 2;
  milestoneId: 'm-1' | 'm-2';
  state: LevelDoubleBonusState;
  isEligible: boolean;
  isQualified: boolean;
  baseRewardUsd: number;
  doubleRewardUsd: number;
  rewardUsd: number; // Effective payout ($40/$400 if qualified, else $20/$200)
  targetCount: number;
  activeInWindow: number;
  totalActiveAtLevel: number;
  windowStartMs: number | null;
  windowEndMs: number | null;
  remainingMs: number;
  label: string;
}

export interface DoubleBonusStatus {
  isPromoEnabled: boolean;
  isPromoLive: boolean;
  isBeforeStart: boolean;
  isAfterEnd: boolean;
  promoStartMs: number;
  promoEndMs: number;
  evaluatedAtMs: number;
  userActivationMs: number | null;
  isNewJanJoining: boolean;
  l1: LevelDoubleBonusInfo;
  l2: LevelDoubleBonusInfo;
}

export interface DoubleBonusMemberInput {
  tier: number;
  hasActiveMining: boolean;
  activationMs?: number | null;
}

export interface ComputeDoubleBonusInput {
  promoEnabled?: boolean;
  nowMs?: number;
  userActivationMs?: number | null;
  hasActiveMining?: boolean;
  activeDirectCount?: number;
  activeL2Count?: number;
  members?: DoubleBonusMemberInput[];
}

/**
 * Safely parse a timestamp (number ms/s, ISO string, or Firestore Timestamp-like object).
 */
export function parseTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Convert seconds to ms if obviously a 10-digit unix timestamp
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e12 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (typeof value === 'object') {
    const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === 'function') {
      const ms = v.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    const secs = typeof v.seconds === 'number' ? v.seconds : typeof v._seconds === 'number' ? v._seconds : null;
    if (secs !== null && Number.isFinite(secs) && secs > 0) {
      return secs * 1000;
    }
  }
  return null;
}

/**
 * Picks the earliest valid positive timestamp from a list of candidates.
 * Used to determine a user's true immutable joining/activation time.
 */
export function pickEarliestValidTimestamp(...candidates: unknown[]): number | null {
  let earliest: number | null = null;
  for (const c of candidates) {
    const ms = parseTimestampMs(c);
    if (ms !== null && (earliest === null || ms < earliest)) {
      earliest = ms;
    }
  }
  return earliest;
}

/**
 * Computes exact Level 1 & Level 2 Double Bonus eligibility and live progress.
 */
export function computeDoubleBonusStatus(input: ComputeDoubleBonusInput): DoubleBonusStatus {
  const isPromoEnabled = input.promoEnabled !== false;
  const nowMs = typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const isBeforeStart = nowMs < DOUBLE_BONUS_PROMO_START_MS;
  const isAfterEnd = nowMs > DOUBLE_BONUS_PROMO_END_MS;
  const isPromoLive = isPromoEnabled && !isBeforeStart && !isAfterEnd;

  const userActivationMs = parseTimestampMs(input.userActivationMs ?? null);
  const isNewJanJoining = Boolean(
    userActivationMs !== null &&
    userActivationMs >= DOUBLE_BONUS_PROMO_START_MS &&
    userActivationMs <= DOUBLE_BONUS_PROMO_END_MS
  );

  const members = input.members || [];
  const totalActiveDirect = typeof input.activeDirectCount === 'number'
    ? input.activeDirectCount
    : members.filter((m) => m.tier === 1 && m.hasActiveMining).length;
  const totalActiveL2 = typeof input.activeL2Count === 'number'
    ? input.activeL2Count
    : members.filter((m) => m.tier === 2 && m.hasActiveMining).length;

  // --- LEVEL 1 (ONLY New Jan-1+ joinings, 72h from activation) ---
  let l1State: LevelDoubleBonusState;
  let l1WindowStart: number | null = null;
  let l1WindowEnd: number | null = null;
  let l1ActiveInWindow = 0;

  if (!isPromoEnabled) {
    l1State = 'disabled';
  } else if (userActivationMs !== null && userActivationMs < DOUBLE_BONUS_PROMO_START_MS) {
    l1State = 'not_eligible_existing';
  } else if (!isNewJanJoining) {
    if (isBeforeStart) {
      l1State = 'upcoming';
      l1WindowStart = DOUBLE_BONUS_PROMO_START_MS;
      l1WindowEnd = DOUBLE_BONUS_PROMO_END_MS;
    } else if (isAfterEnd) {
      l1State = 'expired';
    } else {
      // Promo is live, user hasn't activated yet (if they activate now, their 72h starts!)
      l1State = 'eligible';
      l1WindowStart = nowMs;
      l1WindowEnd = Math.min(nowMs + L1_DOUBLE_WINDOW_MS, DOUBLE_BONUS_PROMO_END_MS);
    }
  } else {
    l1WindowStart = userActivationMs!;
    l1WindowEnd = Math.min(userActivationMs! + L1_DOUBLE_WINDOW_MS, DOUBLE_BONUS_PROMO_END_MS);
    // Count active direct partners activated on/before the 72h deadline (allow 60s clock skew)
    if (members.length > 0) {
      l1ActiveInWindow = members.filter((m) => {
        if (m.tier !== 1 || !m.hasActiveMining) return false;
        const mAct = parseTimestampMs(m.activationMs ?? null);
        if (mAct === null) return false;
        return mAct >= l1WindowStart! - 60_000 && mAct <= l1WindowEnd!;
      }).length;
    } else {
      l1ActiveInWindow = nowMs <= l1WindowEnd ? totalActiveDirect : 0;
    }

    if (l1ActiveInWindow >= L1_TARGET_DIRECTS) {
      l1State = 'qualified';
    } else if (nowMs > l1WindowEnd) {
      l1State = 'expired';
    } else {
      l1State = 'eligible';
    }
  }

  const l1Qualified = isPromoEnabled && l1State === 'qualified';
  const l1RemainingMs = l1WindowEnd !== null ? Math.max(0, l1WindowEnd - nowMs) : 0;

  const l1: LevelDoubleBonusInfo = {
    level: 1,
    milestoneId: 'm-1',
    state: l1State,
    isEligible: isPromoEnabled && (l1State === 'eligible' || l1State === 'qualified'),
    isQualified: l1Qualified,
    baseRewardUsd: L1_BASE_REWARD,
    doubleRewardUsd: L1_DOUBLE_REWARD,
    rewardUsd: l1Qualified ? L1_DOUBLE_REWARD : L1_BASE_REWARD,
    targetCount: L1_TARGET_DIRECTS,
    activeInWindow: l1ActiveInWindow,
    totalActiveAtLevel: totalActiveDirect,
    windowStartMs: l1WindowStart,
    windowEndMs: l1WindowEnd,
    remainingMs: l1RemainingMs,
    label:
      l1State === 'qualified'
        ? '2x Qualified ($40)'
        : l1State === 'eligible'
        ? isNewJanJoining
          ? '72h Window Live'
          : 'Activate Now for 72h 2x'
        : l1State === 'not_eligible_existing'
        ? 'New Jan-1+ Only'
        : l1State === 'upcoming'
        ? 'Starts 1 Jan IST'
        : l1State === 'expired'
        ? 'Window Ended'
        : 'Offer Paused',
  };

  // --- LEVEL 2 (ONLY New Jan-1+ joinings, must reach 100 active L2 by 30 Jan 23:59:59 IST) ---
  let l2State: LevelDoubleBonusState;
  let l2WindowStart: number | null = null;
  let l2WindowEnd: number | null = null;
  let l2ActiveInWindow = 0;

  if (!isPromoEnabled) {
    l2State = 'disabled';
  } else if (userActivationMs !== null && userActivationMs < DOUBLE_BONUS_PROMO_START_MS) {
    l2State = 'not_eligible_existing';
  } else if (!isNewJanJoining) {
    if (isBeforeStart) {
      l2State = 'upcoming';
      l2WindowStart = DOUBLE_BONUS_PROMO_START_MS;
      l2WindowEnd = DOUBLE_BONUS_PROMO_END_MS;
    } else if (isAfterEnd) {
      l2State = 'expired';
    } else {
      // Promo is live, user hasn't activated yet (activating now qualifies until 30 Jan 23:59:59 IST)
      l2State = 'eligible';
      l2WindowStart = nowMs;
      l2WindowEnd = DOUBLE_BONUS_PROMO_END_MS;
    }
  } else {
    l2WindowStart = userActivationMs!;
    l2WindowEnd = Math.min(userActivationMs! + L2_DOUBLE_WINDOW_MS, DOUBLE_BONUS_PROMO_END_MS);

    if (members.length > 0) {
      l2ActiveInWindow = members.filter((m) => {
        if (m.tier !== 2 || !m.hasActiveMining) return false;
        const mAct = parseTimestampMs(m.activationMs ?? null);
        if (mAct === null) return false;
        return mAct >= l2WindowStart! - 60_000 && mAct <= l2WindowEnd!;
      }).length;
    } else {
      l2ActiveInWindow = nowMs <= l2WindowEnd ? totalActiveL2 : 0;
    }

    if (l2ActiveInWindow >= L2_TARGET_TEAM) {
      l2State = 'qualified';
    } else if (nowMs > l2WindowEnd) {
      l2State = 'expired';
    } else {
      l2State = 'eligible';
    }
  }

  const l2Qualified = isPromoEnabled && l2State === 'qualified';
  const l2RemainingMs = l2WindowEnd !== null ? Math.max(0, l2WindowEnd - nowMs) : 0;

  const l2: LevelDoubleBonusInfo = {
    level: 2,
    milestoneId: 'm-2',
    state: l2State,
    isEligible: isPromoEnabled && (l2State === 'eligible' || l2State === 'qualified'),
    isQualified: l2Qualified,
    baseRewardUsd: L2_BASE_REWARD,
    doubleRewardUsd: L2_DOUBLE_REWARD,
    rewardUsd: l2Qualified ? L2_DOUBLE_REWARD : L2_BASE_REWARD,
    targetCount: L2_TARGET_TEAM,
    activeInWindow: l2ActiveInWindow,
    totalActiveAtLevel: totalActiveL2,
    windowStartMs: l2WindowStart,
    windowEndMs: l2WindowEnd,
    remainingMs: l2RemainingMs,
    label:
      l2State === 'qualified'
        ? '2x Qualified ($400)'
        : l2State === 'eligible'
        ? isNewJanJoining
          ? 'By 30 Jan IST'
          : 'Activate Now for 2x'
        : l2State === 'not_eligible_existing'
        ? 'New Jan-1+ Only'
        : l2State === 'upcoming'
        ? 'Starts 1 Jan IST'
        : l2State === 'expired'
        ? 'Window Ended'
        : 'Offer Paused',
  };

  return {
    isPromoEnabled,
    isPromoLive,
    isBeforeStart,
    isAfterEnd,
    promoStartMs: DOUBLE_BONUS_PROMO_START_MS,
    promoEndMs: DOUBLE_BONUS_PROMO_END_MS,
    evaluatedAtMs: nowMs,
    userActivationMs,
    isNewJanJoining,
    l1,
    l2,
  };
}

/**
 * Helper to resolve effective payout for a given milestone ID.
 */
export function resolveMilestoneRewardUsd(
  milestoneId: string,
  baseRewardUsd: number,
  doubleBonusStatus?: DoubleBonusStatus | null
): { rewardUsd: number; isDoubleApplied: boolean; isDoublePreview: boolean } {
  if (!doubleBonusStatus || !doubleBonusStatus.isPromoEnabled) {
    return { rewardUsd: baseRewardUsd, isDoubleApplied: false, isDoublePreview: false };
  }
  if (milestoneId === 'm-1') {
    if (doubleBonusStatus.l1.isQualified) {
      return { rewardUsd: L1_DOUBLE_REWARD, isDoubleApplied: true, isDoublePreview: true };
    }
    return {
      rewardUsd: baseRewardUsd,
      isDoubleApplied: false,
      isDoublePreview:
        doubleBonusStatus.l1.state === 'eligible' || doubleBonusStatus.l1.state === 'upcoming',
    };
  }
  if (milestoneId === 'm-2') {
    if (doubleBonusStatus.l2.isQualified) {
      return { rewardUsd: L2_DOUBLE_REWARD, isDoubleApplied: true, isDoublePreview: true };
    }
    return {
      rewardUsd: baseRewardUsd,
      isDoubleApplied: false,
      isDoublePreview:
        doubleBonusStatus.l2.state === 'eligible' || doubleBonusStatus.l2.state === 'upcoming',
    };
  }
  return { rewardUsd: baseRewardUsd, isDoubleApplied: false, isDoublePreview: false };
}

/**
 * Compact countdown formatter for 72h / 30d promo timers.
 */
export function formatPromoCountdown(msRemaining: number): string {
  const safeMs = Math.max(0, Math.floor(msRemaining));
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  }
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}
