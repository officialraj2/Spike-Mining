import { doc, setDoc, getDocs, getDoc, collection, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { HashrateLevelInfo } from '../types';
import {
  DoubleBonusStatus,
  computeDoubleBonusStatus,
  pickEarliestValidTimestamp,
} from '../utils/doubleBonusPromo';

export interface FirestoreReferralRecord {
  id: string;
  referrerAddress: string;
  refereeAddress: string;
  tier: number;
  referralCode?: string;
  timestamp?: string;
}

export const MASTER_WALLET = '0x3471e07c4d2f7e11c155760a7b386e616b5c3715'.toLowerCase();
export const MASTER_REFERRAL_CODE = 'SPK-3471E0';

export const REFERRAL_POOL_PORTION_USDT = 10.0;
export const MAX_REFERRAL_PAYOUT_LEVEL = 8;
export const REFERRAL_LEVEL_PAYOUTS_USDT: Record<number, number> = {
  1: 5.0,
  2: 2.0,
  3: 1.0,
  4: 0.5,
  5: 0.5,
  6: 0.25,
  7: 0.25,
  8: 0.5,
};

export const BASELINE_MASTER_DIRECTS: Array<{ refereeAddress: string; timestamp: string }> = [];

/**
 * Robust normalizer: parses Ethereum address or referral code from URLs,
 * parameters, codes, or raw addresses. Always returns safe strings <= 64 chars.
 */
export function normalizeSponsor(input: string): { address: string; code: string } {
  if (!input) {
    return { address: MASTER_WALLET, code: MASTER_REFERRAL_CODE };
  }
  let s = input.trim();

  // If input contains full URL or query string, parse out the parameters
  if (s.includes('?') || s.includes('http') || s.includes('/ref/') || s.includes('&')) {
    try {
      const urlStr = s.startsWith('http') ? s : `https://spikenodes.com/${s}`;
      const url = new URL(urlStr);
      const sponsorParam = url.searchParams.get('sponsor');
      const refParam = url.searchParams.get('ref') || url.searchParams.get('code') || url.searchParams.get('referrer');
      if (sponsorParam && /^0x[a-fA-F0-9]{40}$/i.test(sponsorParam.trim())) {
        const addr = sponsorParam.trim().toLowerCase();
        return { address: addr, code: `SPK-${addr.slice(2, 8).toUpperCase()}` };
      }
      if (refParam) {
        s = refParam.trim();
      }
    } catch {}
  }

  // Check if string contains an Ethereum 0x address
  const ethMatch = s.match(/0x[a-fA-F0-9]{40}/i);
  if (ethMatch) {
    const addr = ethMatch[0].toLowerCase();
    return { address: addr, code: `SPK-${addr.slice(2, 8).toUpperCase()}` };
  }

  // Check master wallet keywords
  if (s.toLowerCase().includes('3471e0')) {
    return { address: MASTER_WALLET, code: MASTER_REFERRAL_CODE };
  }

  // Format as clean SPK-XXXXXX code
  const cleanCode = s.toUpperCase().startsWith('SPK-') ? s.toUpperCase() : `SPK-${s.toUpperCase()}`;
  return { address: cleanCode.slice(0, 64), code: cleanCode.slice(0, 32) };
}

/**
 * Check if a user (by wallet address) is already bonded to a sponsor.
 * Checks localStorage, Firestore 'users' doc, Firestore 'referrals' doc, and backend.
 */
export async function isUserAlreadyBonded(walletAddress: string): Promise<{ isBonded: boolean; sponsor?: string }> {
  if (!walletAddress) return { isBonded: false };
  const norm = walletAddress.toLowerCase().trim();

  // 1. Instant check in localStorage
  try {
    const cachedRef = localStorage.getItem(`spike_referred_by_${norm}`);
    const isBondedFlag = localStorage.getItem(`spike_is_bonded_${norm}`);
    const bondedSponsor = localStorage.getItem(`spike_bonded_sponsor_${norm}`);
    if (cachedRef || isBondedFlag === 'true' || bondedSponsor) {
      return { isBonded: true, sponsor: cachedRef || bondedSponsor || undefined };
    }
  } catch {}

  // 2. Check Firestore 'users' collection
  try {
    const uSnap = await getDoc(doc(db, 'users', norm));
    if (uSnap.exists()) {
      const uData = uSnap.data();
      if (uData?.referredBy && uData.referredBy.toLowerCase() !== norm) {
        try {
          localStorage.setItem(`spike_referred_by_${norm}`, uData.referredBy);
          localStorage.setItem(`spike_is_bonded_${norm}`, 'true');
        } catch {}
        return { isBonded: true, sponsor: uData.referredBy };
      }
    }
  } catch {}

  // 3. Check Firestore 'referrals' collection (document ref_{norm})
  try {
    const cleanId = `ref_${norm.replace(/[^a-zA-Z0-9]/g, '')}`;
    const refSnap = await getDoc(doc(db, 'referrals', cleanId));
    if (refSnap.exists()) {
      const rData = refSnap.data();
      if (rData?.referrerAddress && rData.referrerAddress.toLowerCase() !== norm) {
        try {
          localStorage.setItem(`spike_referred_by_${norm}`, rData.referrerAddress);
          localStorage.setItem(`spike_is_bonded_${norm}`, 'true');
        } catch {}
        return { isBonded: true, sponsor: rData.referrerAddress };
      }
    }
  } catch {}

  // 4. Check backend API
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`/api/referrals/check-bonded?address=${encodeURIComponent(norm)}`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data && data.isBonded) {
        try {
          if (data.sponsor) localStorage.setItem(`spike_referred_by_${norm}`, data.sponsor);
          localStorage.setItem(`spike_is_bonded_${norm}`, 'true');
        } catch {}
        return { isBonded: true, sponsor: data.sponsor };
      }
    }
  } catch {}

  return { isBonded: false };
}

/**
 * Register a referral directly in Cloud Firestore.
 * This runs client-side directly from the browser to Google Cloud Firestore,
 * so even on static hosting (like Hostinger public_html) without a Node.js server,
 * the referral is permanently persisted across devices and visible to the sponsor!
 */
export async function registerReferralInFirestore(
  referrerCodeOrAddr: string,
  refereeAddress: string
): Promise<{ success: boolean; error?: string; alreadyBonded?: boolean; existingSponsor?: string; message?: string }> {
  try {
    if (!refereeAddress || !referrerCodeOrAddr) {
      return { success: false, error: 'Missing address or sponsor' };
    }

    const normReferee = refereeAddress.toLowerCase().trim();
    let { address: normReferrer, code: sponsorCode } = normalizeSponsor(referrerCodeOrAddr);

    if (normReferrer.toLowerCase() === normReferee) {
      return { success: false, error: 'Self-referral is not allowed' };
    }

    // If normReferrer is an SPK code or slice rather than a full 0x BSC address, attempt resolving to real 0x address in Firestore
    if (!normReferrer.startsWith('0x') || normReferrer.length < 42) {
      try {
        const uSnap = await getDocs(
          query(collection(db, 'users'), where('referralCode', '==', sponsorCode.toUpperCase()))
        );
        if (!uSnap.empty) {
          const uDoc = uSnap.docs[0].data();
          if (uDoc?.address && uDoc.address.startsWith('0x')) {
            normReferrer = uDoc.address.toLowerCase();
          }
        } else {
          // Check slice in address
          const hex6 = sponsorCode.replace(/^(spike-|spk-)/i, '').toLowerCase();
          const allUsers = await getDocs(collection(db, 'users'));
          allUsers.forEach((d) => {
            const uData = d.data();
            const addr = (uData.address || d.id || '').toLowerCase();
            if (addr.startsWith(`0x${hex6}`) || addr.includes(hex6)) {
              normReferrer = addr;
            }
          });
        }
      } catch {}
    }

    // Create a deterministic document ID for this referee
    const cleanId = `ref_${normReferee.replace(/[^a-zA-Z0-9]/g, '')}`;
    const docRef = doc(db, 'referrals', cleanId);

    // CRITICAL SECURITY CHECK: Check if this referee wallet is ALREADY bonded to a sponsor in Firestore
    let existingSponsor = '';
    try {
      const refSnap = await getDoc(docRef);
      if (refSnap.exists()) {
        existingSponsor = (refSnap.data()?.referrerAddress || '').trim();
      }
      if (!existingSponsor) {
        const uSnap = await getDoc(doc(db, 'users', normReferee));
        if (uSnap.exists()) {
          existingSponsor = (uSnap.data()?.referredBy || '').trim();
        }
      }
    } catch {}

    if (!existingSponsor) {
      existingSponsor = (localStorage.getItem(`spike_referred_by_${normReferee}`) || localStorage.getItem(`spike_bonded_sponsor_${normReferee}`) || '').trim();
    }

    if (existingSponsor && existingSponsor.toLowerCase() !== normReferee) {
      const isSameSponsor = existingSponsor.toLowerCase() === normReferrer.toLowerCase() ||
        existingSponsor.toLowerCase() === sponsorCode.toLowerCase() ||
        (normReferrer.length >= 10 && existingSponsor.toLowerCase().includes(normReferrer.slice(2, 8).toLowerCase()));

      if (!isSameSponsor) {
        // User already exists! DO NOT overwrite sponsor. Reject reassignment.
        console.warn(`[Referral Lock] Referee ${normReferee} is already bonded to ${existingSponsor}. Re-bonding to ${normReferrer} denied.`);
        return {
          success: false,
          alreadyBonded: true,
          existingSponsor,
          error: `User already exists! This wallet is already permanently registered under verified sponsor ${existingSponsor.slice(0, 6)}...${existingSponsor.slice(-4)}. Re-bonding under another sponsor is not permitted.`,
        };
      } else {
        // Same sponsor, already bonded
        return {
          success: true,
          alreadyBonded: true,
          existingSponsor,
          message: 'Partner is already bonded under this verified sponsor.',
        };
      }
    }

    const now = new Date().toISOString();
    const data: FirestoreReferralRecord = {
      id: cleanId,
      referrerAddress: normReferrer.slice(0, 64),
      refereeAddress: normReferee.slice(0, 64),
      tier: 1,
      referralCode: sponsorCode.slice(0, 32),
      timestamp: now,
    };

    await setDoc(docRef, data, { merge: true });

    // Also update referee's user record in Firestore so referredBy is persistently bonded
    try {
      const refereeUserDoc = doc(db, 'users', normReferee);
      await setDoc(refereeUserDoc, {
        address: normReferee,
        referredBy: normReferrer.slice(0, 64),
        lastActive: now,
      }, { merge: true });
    } catch {}

    // Cache locally for instant UI responsiveness
    try {
      localStorage.setItem(`spike_referred_by_${normReferee}`, normReferrer);
      localStorage.setItem(`spike_is_bonded_${normReferee}`, 'true');
      localStorage.setItem(`spike_bonded_sponsor_${normReferee}`, normReferrer);
    } catch {}

    // Also update sponsor's local cached count if on the same browser
    try {
      const sponsorKey = `spike_referral_stats_${normReferrer}`;
      const existing = localStorage.getItem(sponsorKey);
      if (existing) {
        const parsed = JSON.parse(existing);
        parsed.directPartners = (parsed.directPartners || 0) + 1;
        parsed.totalPartners = (parsed.totalPartners || 0) + 1;
        if (Array.isArray(parsed.referrals)) {
          parsed.referrals.unshift({
            id: cleanId,
            address: normReferee,
            refereeAddress: normReferee,
            tier: 1,
            joinedAt: now,
            createdAt: now,
            activeMiners: 1,
            volumeUsdt: 150,
            totalCommission: 0,
          });
        }
        localStorage.setItem(sponsorKey, JSON.stringify(parsed));
      }
    } catch {}

    return { success: true };
  } catch (err: any) {
    console.warn('[Firestore Referral Register Handled]:', err?.message || err);
    return { success: false, error: err?.message || 'Firestore write failed' };
  }
}

export interface ResolvedReferralItem {
  id: string;
  refereeAddress: string;
  address: string;
  tier: number;
  joinedAt: string;
  createdAt: string;
  volumeUsdt: number;
  commissionUsdt: number;
  hasActiveMining?: boolean;
  activationMs?: number | null;
}

export interface FirestoreReferralTreeStats {
  directPartners: number;
  downlinePartners: number;
  totalPartners: number;
  activeDirectPartners: number;
  activeDownlinePartners: number;
  activeTotalPartners: number;
  levelCounts: Record<number, number>;
  activeLevelCounts: Record<number, number>;
  referrals: ResolvedReferralItem[];
  referralBonusTotal: number;
  todayReferralBonus: number;
  todayMilestoneBonus: number;
  todayEarning: number;
  unlockedReferralLevels: number;
  milestoneRewardsClaimed: number;
  claimedMilestoneIds?: string[];
  hashrateInfo?: HashrateLevelInfo;
  doubleBonusStatus?: DoubleBonusStatus;
}

/**
 * Pure client-side mirror of server calculateUserHashrate:
 * Only ACTIVE partners count toward hashrate boost tiers (100 -> 200 -> 400 -> 600 -> 857.14 VH/s).
 * Admin customHashrate override always takes precedence.
 */
export function calculateHashrateFromActiveStats(
  activeLevelCounts: Record<number, number>,
  activeTotalTeamCount: number,
  userDoc?: { customHashrate?: number | null; customHashrateReason?: string } | null
): HashrateLevelInfo {
  const l1Count = activeLevelCounts[1] || 0;
  const l2Count = activeLevelCounts[2] || 0;
  const l3Count = activeLevelCounts[3] || 0;
  const l4Count = activeLevelCounts[4] || 0;

  if (userDoc && typeof userDoc.customHashrate === 'number' && userDoc.customHashrate > 0) {
    const customDays = +(6000 / userDoc.customHashrate).toFixed(1);
    return {
      level: 'Custom Admin',
      levelNumber: -1,
      hashrate: userDoc.customHashrate,
      unit: 'VH/s',
      targetDays: customDays,
      dailySpkYield: +(userDoc.customHashrate / 6000).toFixed(5),
      requirementText: `Admin Override (${userDoc.customHashrateReason || 'Manual Rate'})`,
      directCount: l1Count,
      totalTeamCount: activeTotalTeamCount,
      levelCounts: activeLevelCounts,
      isCustomOverride: true,
      nextTier: null,
    };
  }

  const l1Hash = 200;
  const l2Hash = 400;
  const l3Hash = 600;
  const l4Hash = 857.14;

  if (l4Count >= 5000 || activeTotalTeamCount >= 5000) {
    return {
      level: 'Level 4',
      levelNumber: 4,
      hashrate: l4Hash,
      unit: 'VH/s',
      targetDays: 7,
      dailySpkYield: +(l4Hash / 6000).toFixed(5),
      requirementText: '5,000 Active Team in Level 4',
      directCount: l1Count,
      totalTeamCount: activeTotalTeamCount,
      levelCounts: activeLevelCounts,
      isCustomOverride: false,
      nextTier: null,
    };
  } else if (l3Count >= 1000 || activeTotalTeamCount >= 1000) {
    return {
      level: 'Level 3',
      levelNumber: 3,
      hashrate: l3Hash,
      unit: 'VH/s',
      targetDays: 10,
      dailySpkYield: +(l3Hash / 6000).toFixed(5),
      requirementText: '1,000 Active Team in Level 3',
      directCount: l1Count,
      totalTeamCount: activeTotalTeamCount,
      levelCounts: activeLevelCounts,
      isCustomOverride: false,
      nextTier: {
        level: 'Level 4',
        hashrate: l4Hash,
        requirementText: '5,000 Active Team in Level 4',
        neededInLevel: Math.max(0, 5000 - l4Count),
        neededTeam: Math.max(0, 5000 - activeTotalTeamCount),
      },
    };
  } else if (l2Count >= 100 || activeTotalTeamCount >= 100) {
    return {
      level: 'Level 2',
      levelNumber: 2,
      hashrate: l2Hash,
      unit: 'VH/s',
      targetDays: 15,
      dailySpkYield: +(l2Hash / 6000).toFixed(5),
      requirementText: '100 Active Team in Level 2',
      directCount: l1Count,
      totalTeamCount: activeTotalTeamCount,
      levelCounts: activeLevelCounts,
      isCustomOverride: false,
      nextTier: {
        level: 'Level 3',
        hashrate: l3Hash,
        requirementText: '1,000 Active Team in Level 3',
        neededInLevel: Math.max(0, 1000 - l3Count),
        neededTeam: Math.max(0, 1000 - activeTotalTeamCount),
      },
    };
  } else if (l1Count >= 10) {
    return {
      level: 'Level 1',
      levelNumber: 1,
      hashrate: l1Hash,
      unit: 'VH/s',
      targetDays: 30,
      dailySpkYield: +(l1Hash / 6000).toFixed(5),
      requirementText: '10 Active Direct Referrals in Level 1',
      directCount: l1Count,
      totalTeamCount: activeTotalTeamCount,
      levelCounts: activeLevelCounts,
      isCustomOverride: false,
      nextTier: {
        level: 'Level 2',
        hashrate: l2Hash,
        requirementText: '100 Active Team in Level 2',
        neededInLevel: Math.max(0, 100 - l2Count),
        neededTeam: Math.max(0, 100 - activeTotalTeamCount),
      },
    };
  }

  return {
    level: 'Fresh user',
    levelNumber: 0,
    hashrate: 100,
    unit: 'VH/s',
    targetDays: 60,
    dailySpkYield: +(100 / 6000).toFixed(5),
    requirementText: '0 Active Referrals (Base Tier)',
    directCount: l1Count,
    totalTeamCount: activeTotalTeamCount,
    levelCounts: activeLevelCounts,
    isCustomOverride: false,
    nextTier: {
      level: 'Level 1',
      hashrate: l1Hash,
      requirementText: '10 Active Direct Referrals in Level 1',
      neededDirects: Math.max(0, 10 - l1Count),
      neededInLevel: Math.max(0, 10 - l1Count),
      neededTeam: 0,
    },
  };
}

/**
 * Fallback 8-level $10 referral pool distributor executed directly against Cloud Firestore
 * when static hosting cannot reach POST /api/treasury/deposit.
 * Strictly enforces:
 * - Exact $10 split (L1:$5, L2:$2, L3:$1, L4:$0.50, L5:$0.50, L6:$0.25, L7:$0.25, L8:$0.50)
 * - 1:1 active direct-referral unlock rule (Level L requires >= L ACTIVE direct referrals, and upline must be active)
 * - Idempotency via users/{activator}.referralPoolDistributed and deterministic tx doc IDs
 * - Remainder routed to Protocol Treasury Pool (settings/global.treasuryBalanceUsdt)
 */
export async function distributeReferralPoolInFirestore(
  activatorAddress: string,
  txHash?: string
): Promise<{
  success: boolean;
  alreadyDistributed?: boolean;
  distributedTotal: number;
  treasuryRemainder: number;
}> {
  if (!activatorAddress || !/^0x[a-fA-F0-9]{40}$/.test(activatorAddress.trim())) {
    return { success: false, distributedTotal: 0, treasuryRemainder: 0 };
  }

  const normActivator = activatorAddress.toLowerCase().trim();
  const cleanHash =
    txHash && txHash.startsWith('0x')
      ? txHash
      : `0x${Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('')}`;
  const nowIso = new Date().toISOString();

  try {
    // 1. Idempotency check on activator user doc
    const activatorUserRef = doc(db, 'users', normActivator);
    const activatorSnap = await getDoc(activatorUserRef).catch(() => null);
    const activatorData = activatorSnap && activatorSnap.exists() ? (activatorSnap.data() as any) : null;
    if (activatorData?.referralPoolDistributed === true) {
      return { success: true, alreadyDistributed: true, distributedTotal: 0, treasuryRemainder: 0 };
    }

    // Also guard via deterministic L1 tx or deposit doc lookup
    const activatorTag = normActivator.slice(2, 12);
    const safeCleanId = (id: string) => id.replace(/[^a-zA-Z0-9_\-.]/g, '_').slice(0, 64);

    // 2. Load users, referrals, and mining_sessions once to resolve upline chain and exact ACTIVE direct counts
    const [refSnap, userSnap, sessSnap] = await Promise.all([
      getDocs(collection(db, 'referrals')).catch(() => null),
      getDocs(collection(db, 'users')).catch(() => null),
      getDocs(collection(db, 'mining_sessions')).catch(() => null),
    ]);

    const userMap = new Map<string, any>();
    const codeToAddr = new Map<string, string>();
    const activeMinersSet = new Set<string>([normActivator]);
    userSnap?.forEach((d) => {
      const data = d.data() as any;
      const addr = String(data.address || d.id || '').toLowerCase().trim();
      if (!addr || !addr.startsWith('0x')) return;
      userMap.set(addr, { ...data, address: addr });
      if (
        data.hasActivatedMining ||
        data.hasDepositedTreasury ||
        data.referralPoolDistributed === true ||
        (data.miningCycleStartTime && Number(data.miningCycleStartTime) > 0)
      ) {
        activeMinersSet.add(addr);
      }
      const code = String(data.referralCode || `SPK-${addr.slice(2, 8).toUpperCase()}`).toLowerCase();
      codeToAddr.set(code, addr);
      codeToAddr.set(addr.slice(2, 8), addr);
    });
    sessSnap?.forEach((d) => {
      const sData = d.data() as any;
      const addr = String(sData.userAddress || '').toLowerCase().trim();
      if (addr && (sData.status === 'mining' || sData.status === 'active' || (sData.startTime && Number(sData.startTime) > 0))) {
        activeMinersSet.add(addr);
      }
    });

    const refByChild = new Map<string, string>();
    const directsByParent = new Map<string, Set<string>>();
    const registerEdge = (parentRaw: string, childRaw: string) => {
      const child = String(childRaw || '').toLowerCase().trim();
      const parentClean = String(parentRaw || '').toLowerCase().trim();
      if (!child || !parentClean || child === parentClean) return;
      let parent = parentClean;
      if (!parent.startsWith('0x') || parent.length < 42) {
        const rawCode = parent.replace(/^(spike-|spk-)/i, '');
        parent = codeToAddr.get(parent) || codeToAddr.get(rawCode) || parent;
      }
      if (!refByChild.has(child)) {
        refByChild.set(child, parent);
      }
      if (!directsByParent.has(parent)) {
        directsByParent.set(parent, new Set<string>());
      }
      directsByParent.get(parent)!.add(child);
    };

    refSnap?.forEach((d) => {
      const data = d.data() as any;
      registerEdge(data.referrerAddress || data.referrer || data.referralCode || '', data.refereeAddress || data.address || d.id.replace(/^ref_/, ''));
    });
    userMap.forEach((uData, addr) => {
      if (uData.referredBy) {
        registerEdge(uData.referredBy, addr);
      }
    });

    const resolveAddr = (input: string | null | undefined): string | null => {
      if (!input) return null;
      const clean = String(input).toLowerCase().trim();
      if (clean.startsWith('0x') && clean.length === 42) return clean;
      const rawCode = clean.replace(/^(spike-|spk-)/i, '');
      return codeToAddr.get(clean) || codeToAddr.get(rawCode) || null;
    };

    // 3. Record deposit transaction doc (schema-compliant with isValidRewardTransaction)
    const depTxId = safeCleanId(`dep_${activatorTag}_${cleanHash.slice(2, 10)}`);
    await setDoc(
      doc(db, 'transactions', depTxId),
      {
        id: depTxId,
        userAddress: normActivator,
        txHash: cleanHash,
        type: 'deposit',
        amount: 20,
        currency: 'USDT',
        status: 'Confirmed',
        details: 'Protocol Entry Fee ($20.00 USDT): $10.00 Mining Activation + $10.00 8-Level Referral Pool.',
        timestamp: nowIso,
      },
      { merge: true }
    ).catch(() => {});

    // 4. Walk up to 8 upline levels and distribute $10 pool
    const visited = new Set<string>([normActivator]);
    let currentRefInput: string | null = activatorData?.referredBy || refByChild.get(normActivator) || null;
    let distributedTotal = 0;
    let treasuryRemainder = 0;

    for (let lvl = 1; lvl <= MAX_REFERRAL_PAYOUT_LEVEL; lvl++) {
      const levelAmount = REFERRAL_LEVEL_PAYOUTS_USDT[lvl] || 0;
      if (levelAmount <= 0) continue;

      const uplineAddr = resolveAddr(currentRefInput);
      if (!uplineAddr || visited.has(uplineAddr)) {
        treasuryRemainder = +(treasuryRemainder + levelAmount).toFixed(2);
        currentRefInput = null;
        continue;
      }

      visited.add(uplineAddr);
      const uplineDirectSet = directsByParent.get(uplineAddr) || new Set<string>();
      let uplineActiveDirectCount = 0;
      uplineDirectSet.forEach((dAddr) => {
        if (dAddr === normActivator || activeMinersSet.has(dAddr)) {
          uplineActiveDirectCount++;
        }
      });
      const isUplineActive = activeMinersSet.has(uplineAddr);
      const effectiveDirects = lvl === 1 ? Math.max(uplineActiveDirectCount, 1) : uplineActiveDirectCount;
      const uplineData = userMap.get(uplineAddr);

      if (isUplineActive && effectiveDirects >= lvl) {
        const bonusTxId = safeCleanId(`refbonus_${activatorTag}_L${lvl}`);
        const bonusTxSnap = await getDoc(doc(db, 'transactions', bonusTxId)).catch(() => null);
        if (!bonusTxSnap || !bonusTxSnap.exists()) {
          await setDoc(
            doc(db, 'transactions', bonusTxId),
            {
              id: bonusTxId,
              userAddress: uplineAddr,
              txHash: `${cleanHash.slice(0, 58)}-L${lvl}`,
              type: 'referral_bonus',
              amount: levelAmount,
              currency: 'USDT',
              status: 'Confirmed',
              details: `Level ${lvl} Referral Bonus (+$${levelAmount.toFixed(2)} USDT) from ${normActivator} (${effectiveDirects} active directs unlocked L1-L${Math.min(MAX_REFERRAL_PAYOUT_LEVEL, effectiveDirects)})`,
              timestamp: nowIso,
            },
            { merge: true }
          );

          // Safely update upline balanceUsdt preserving immutable role/status/address
          if (uplineData && typeof uplineData.role === 'string' && typeof uplineData.status === 'string') {
            const nextBal = +((Number(uplineData.balanceUsdt) || 0) + levelAmount).toFixed(2);
            await setDoc(
              doc(db, 'users', uplineAddr),
              {
                address: uplineData.address || uplineAddr,
                balanceUsdt: nextBal,
                role: uplineData.role,
                status: uplineData.status,
                lastActive: nowIso,
              },
              { merge: true }
            ).catch(() => {});
          }

          // Update Level 1 direct referral edge commissionUsdt
          if (lvl === 1) {
            const cleanRefId = `ref_${normActivator.replace(/[^a-zA-Z0-9]/g, '')}`;
            const edgeSnap = await getDoc(doc(db, 'referrals', cleanRefId)).catch(() => null);
            if (edgeSnap && edgeSnap.exists()) {
              const eData = edgeSnap.data() as any;
              await setDoc(
                doc(db, 'referrals', cleanRefId),
                {
                  id: eData.id || cleanRefId,
                  referrerAddress: eData.referrerAddress || uplineAddr,
                  refereeAddress: eData.refereeAddress || normActivator,
                  tier: Number(eData.tier) || 1,
                  commissionUsdt: +((Number(eData.commissionUsdt) || 0) + levelAmount).toFixed(2),
                },
                { merge: true }
              ).catch(() => {});
            }
          }

          distributedTotal = +(distributedTotal + levelAmount).toFixed(2);
        }
      } else {
        treasuryRemainder = +(treasuryRemainder + levelAmount).toFixed(2);
      }

      currentRefInput = uplineData?.referredBy || refByChild.get(uplineAddr) || null;
    }

    // 5. Route locked/missing remainder to Protocol Treasury Pool safely (rule-compliant)
    if (treasuryRemainder > 0) {
      const settingsRef = doc(db, 'settings', 'global');
      const settingsSnap = await getDoc(settingsRef).catch(() => null);
      if (settingsSnap && settingsSnap.exists()) {
        const sData = settingsSnap.data() as any;
        if (typeof sData.maintenanceMode === 'boolean') {
          const curTreasury = typeof sData.treasuryBalanceUsdt === 'number' ? sData.treasuryBalanceUsdt : 0;
          await setDoc(
            settingsRef,
            {
              maintenanceMode: sData.maintenanceMode,
              treasuryBalanceUsdt: +(curTreasury + treasuryRemainder).toFixed(2),
              updatedAt: nowIso,
            },
            { merge: true }
          ).catch(() => {});
        }
      }
    }

    // 6. Mark activator as distributed (preserving role/status/address)
    await setDoc(
      activatorUserRef,
      {
        address: activatorData?.address || normActivator,
        balanceUsdt: typeof activatorData?.balanceUsdt === 'number' ? activatorData.balanceUsdt : 0,
        role: activatorData?.role || 'user',
        status: activatorData?.status || 'active',
        hasDepositedTreasury: true,
        hasActivatedMining: true,
        referralPoolDistributed: true,
        lastActive: nowIso,
      },
      { merge: true }
    ).catch(() => {});

    return { success: true, distributedTotal, treasuryRemainder };
  } catch (err) {
    console.warn('[Firestore Referral Pool Distribute Notice]:', err);
    return { success: false, distributedTotal: 0, treasuryRemainder: 0 };
  }
}

/**
 * Fetch all direct and downline referrals for a sponsor wallet directly from Cloud Firestore + Baseline.
 * Traverses Unilevel Tree across all 9 levels so that:
 * 1. Direct partner joins count in directPartners (Tier 1).
 * 2. Downline partner joins count in downlinePartners (Tier 2 through Tier 9).
 * 3. Only partners who have activated their mining rings qualify for milestone unlocks and activeLevelCounts.
 * 4. Also computes referralBonusTotal, todayReferralBonus, todayMilestoneBonus, and todayEarning from Firestore.
 */
export async function getReferralsFromFirestore(walletAddress: string): Promise<FirestoreReferralTreeStats> {
  const emptyStats: FirestoreReferralTreeStats = {
    directPartners: 0,
    downlinePartners: 0,
    totalPartners: 0,
    activeDirectPartners: 0,
    activeDownlinePartners: 0,
    activeTotalPartners: 0,
    levelCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 },
    activeLevelCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 },
    referrals: [],
    referralBonusTotal: 0,
    todayReferralBonus: 0,
    todayMilestoneBonus: 0,
    todayEarning: 0,
    unlockedReferralLevels: 0,
    milestoneRewardsClaimed: 0,
  };

  try {
    if (!walletAddress) return emptyStats;
    const norm = walletAddress.toLowerCase().trim();
    const hex6 = norm.startsWith('0x') ? norm.slice(2, 8) : norm.replace(/^(spike-|spk-)/i, '').slice(0, 6);
    const code = `SPK-${hex6.toUpperCase()}`;
    const isMaster = norm === MASTER_WALLET || norm.includes('3471e0');

    // 1. Gather all edges from Firestore referrals collection and users collection
    interface NetworkEdge {
      id: string;
      referrer: string;
      referee: string;
      tier: number;
      timestamp: string;
      volumeUsdt: number;
      commissionUsdt: number;
    }
    const edgeMap = new Map<string, NetworkEdge>();

    // Baseline direct partners for master wallet
    if (isMaster) {
      BASELINE_MASTER_DIRECTS.forEach((r, i) => {
        const addr = r.refereeAddress.toLowerCase();
        edgeMap.set(`edge_base_${addr}`, {
          id: `base_${i}_${addr.slice(2, 8)}`,
          referrer: MASTER_WALLET,
          referee: r.refereeAddress,
          tier: 1,
          timestamp: r.timestamp,
          volumeUsdt: 150,
          commissionUsdt: 0,
        });
      });
    }

    // Fetch all records from 'referrals' collection
    try {
      const refSnap = await getDocs(collection(db, 'referrals'));
      refSnap.forEach((d) => {
        const data = d.data() as any;
        const refAddr = (data.referrerAddress || data.referrer || data.referralCode || '').trim();
        const refereeAddr = (data.refereeAddress || data.address || d.id.replace(/^ref_/, '') || '').trim();
        if (refAddr && refereeAddr && refAddr.toLowerCase() !== refereeAddr.toLowerCase()) {
          const time = data.timestamp || data.createdAt || data.joinedAt || new Date().toISOString();
          const key = `ref_${refereeAddr.toLowerCase()}`;
          if (!edgeMap.has(key)) {
            edgeMap.set(key, {
              id: d.id,
              referrer: refAddr,
              referee: refereeAddr,
              tier: data.tier || 1,
              timestamp: time,
              volumeUsdt: Number(data.volumeUsdt) || 150,
              commissionUsdt: Number(data.commissionUsdt) || 0,
            });
          }
        }
      });
    } catch (e) {
      console.warn('[Firestore referrals collection fetch notice]:', e);
    }

    // Fetch all records from 'users' collection once (captures referredBy, active mining status, and immutable join timestamps)
    const activeMinersSet = new Set<string>();
    const userActivationMap = new Map<string, number>();
    const userCycleFallbackMap = new Map<string, number>();
    const recordEarliestActivation = (addr: string, ...candidates: unknown[]) => {
      const a = addr.toLowerCase().trim();
      if (!a) return;
      const earliest = pickEarliestValidTimestamp(...candidates);
      if (earliest !== null) {
        const prev = userActivationMap.get(a);
        if (prev === undefined || earliest < prev) {
          userActivationMap.set(a, earliest);
        }
      }
    };

    let targetUserDoc: any = null;
    try {
      const userSnap = await getDocs(collection(db, 'users'));
      userSnap.forEach((d) => {
        const uData = d.data() as any;
        const refereeAddr = (uData.address || d.id || '').trim();
        const refAddr = (uData.referredBy || '').trim();
        const addrNorm = refereeAddr.toLowerCase();
        if (addrNorm === norm) {
          targetUserDoc = uData;
        }
        const isActive = Boolean(
          uData.hasActivatedMining ||
          uData.hasDepositedTreasury ||
          (uData.miningCycleStartTime && Number(uData.miningCycleStartTime) > 0)
        );
        if (addrNorm && isActive) {
          activeMinersSet.add(addrNorm);
          recordEarliestActivation(addrNorm, uData.firstMiningStart, uData.activatedAt, uData.createdAt);
          const cycleMs = pickEarliestValidTimestamp(uData.miningCycleStartTime);
          if (cycleMs !== null) userCycleFallbackMap.set(addrNorm, cycleMs);
        }
        if (refAddr && refereeAddr && refAddr.toLowerCase() !== addrNorm) {
          const key = `ref_${addrNorm}`;
          if (!edgeMap.has(key)) {
            const time = uData.createdAt || uData.lastActive || new Date().toISOString();
            edgeMap.set(key, {
              id: `user_ref_${refereeAddr.slice(2, 8)}`,
              referrer: refAddr,
              referee: refereeAddr,
              tier: 1,
              timestamp: time,
              volumeUsdt: 150,
              commissionUsdt: 0,
            });
          }
        }
      });
    } catch (e) {
      console.warn('[Firestore users collection fetch notice]:', e);
    }

    const allEdges = Array.from(edgeMap.values());

    // Helper to test if a referral edge matches a given sponsor address/code
    const matchesSponsor = (edgeReferrer: string, targetAddr: string, targetSlice: string, targetCode: string): boolean => {
      const r = edgeReferrer.toLowerCase().trim();
      const t = targetAddr.toLowerCase().trim();
      const s = targetSlice.toLowerCase().trim();
      const c = targetCode.toLowerCase().trim();
      if (r === t || r === c || r === `spike-${s}` || r === s) return true;
      if (s.length >= 6 && r.includes(s)) return true;
      if (targetAddr.length >= 10 && r.includes(targetAddr.slice(2, 8))) return true;
      return false;
    };

    try {
      const sessSnap = await getDocs(collection(db, 'mining_sessions'));
      sessSnap.forEach((d) => {
        const sData = d.data() as any;
        const addr = (sData.userAddress || '').toLowerCase().trim();
        if (addr && (sData.status === 'mining' || sData.status === 'active' || (sData.startTime && Number(sData.startTime) > 0))) {
          activeMinersSet.add(addr);
          recordEarliestActivation(addr, sData.startTime, sData.createdAt);
        }
      });
    } catch {}

    // Level-by-level BFS traversal across unilevel structure (Level 1 direct, Levels 2..9 downline)
    const levelCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
    const activeLevelCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
    const visited = new Set<string>();
    visited.add(norm);
    visited.add(code.toLowerCase());
    visited.add(hex6.toLowerCase());
    if (isMaster) {
      visited.add(MASTER_WALLET);
      visited.add(MASTER_REFERRAL_CODE.toLowerCase());
    }

    const resolvedMembersMap = new Map<string, ResolvedReferralItem>();

    // 1. LEVEL 1 (DIRECTS)
    const level1Queue: string[] = [];
    allEdges.forEach((edge) => {
      const child = edge.referee.toLowerCase().trim();
      if (!child || visited.has(child)) return;

      const isDirectMatch = matchesSponsor(edge.referrer, norm, hex6, code) ||
        (isMaster && (edge.referrer.toLowerCase() === MASTER_REFERRAL_CODE.toLowerCase() || edge.referrer.toLowerCase().includes('3471e0')));

      if (isDirectMatch) {
        visited.add(child);
        level1Queue.push(child);
        const isActive = activeMinersSet.has(child);
        if (isActive) {
          activeLevelCounts[1] = (activeLevelCounts[1] || 0) + 1;
        }
        resolvedMembersMap.set(child, {
          id: edge.id,
          refereeAddress: edge.referee,
          address: edge.referee,
          tier: 1,
          joinedAt: edge.timestamp,
          createdAt: edge.timestamp,
          volumeUsdt: edge.volumeUsdt,
          commissionUsdt: edge.commissionUsdt,
          hasActiveMining: isActive,
        });
      }
    });

    levelCounts[1] = level1Queue.length;

    // 2. DOWNLINE LEVELS (2 through 9)
    let currentQueue = level1Queue;
    let currentLevel = 2;

    while (currentQueue.length > 0 && currentLevel <= 9) {
      const nextQueue: string[] = [];
      for (const parent of currentQueue) {
        const pSlice = parent.startsWith('0x') ? parent.slice(2, 8) : parent.replace(/^(spike-|spk-)/i, '').slice(0, 6);
        const pCode = `SPK-${pSlice.toUpperCase()}`;

        allEdges.forEach((edge) => {
          const child = edge.referee.toLowerCase().trim();
          if (!child || visited.has(child)) return;

          if (matchesSponsor(edge.referrer, parent, pSlice, pCode)) {
            visited.add(child);
            nextQueue.push(child);
            const isActive = activeMinersSet.has(child);
            if (isActive) {
              activeLevelCounts[currentLevel] = (activeLevelCounts[currentLevel] || 0) + 1;
            }
            resolvedMembersMap.set(child, {
              id: edge.id,
              refereeAddress: edge.referee,
              address: edge.referee,
              tier: currentLevel,
              joinedAt: edge.timestamp,
              createdAt: edge.timestamp,
              volumeUsdt: edge.volumeUsdt,
              commissionUsdt: edge.commissionUsdt,
              hasActiveMining: isActive,
            });
          }
        });
      }

      levelCounts[currentLevel] = nextQueue.length;
      currentQueue = nextQueue;
      currentLevel++;
    }

    const directPartners = levelCounts[1];
    let downlinePartners = 0;
    for (let lvl = 2; lvl <= 9; lvl++) {
      downlinePartners += (levelCounts[lvl] || 0);
    }
    const totalPartners = directPartners + downlinePartners;

    const activeDirectPartners = activeLevelCounts[1] || 0;
    let activeDownlinePartners = 0;
    for (let lvl = 2; lvl <= 9; lvl++) {
      activeDownlinePartners += (activeLevelCounts[lvl] || 0);
    }
    const activeTotalPartners = activeDirectPartners + activeDownlinePartners;

    const referrals = Array.from(resolvedMembersMap.values());
    referrals.sort((a, b) => {
      const timeA = new Date(a.createdAt || a.joinedAt || 0).getTime();
      const timeB = new Date(b.createdAt || b.joinedAt || 0).getTime();
      return timeB - timeA; // Newest joins at the top (datewise descending)
    });

    // Query referral_bonus, milestone_reward & deposit transactions (deposits give exact immutable activation timestamp)
    const todayIso = new Date().toISOString().slice(0, 10);
    let referralBonusFromTx = 0;
    let todayReferralBonus = 0;
    let milestoneRewardsClaimed = 0;
    let todayMilestoneBonus = 0;
    const claimedMilestoneIdsSet = new Set<string>();
    let doubleBonusPromoEnabled = true;

    try {
      const settingsSnap = await getDoc(doc(db, 'settings', 'global'));
      if (settingsSnap.exists()) {
        const sData = settingsSnap.data() as any;
        if (typeof sData.doubleBonusPromoEnabled === 'boolean') {
          doubleBonusPromoEnabled = sData.doubleBonusPromoEnabled;
        }
      }
    } catch {}

    try {
      const bonusSnap = await getDocs(
        query(collection(db, 'transactions'), where('type', 'in', ['referral_bonus', 'milestone_reward', 'deposit']))
      );
      bonusSnap.forEach((d) => {
        const t = d.data() as any;
        const txUser = String(t.userAddress || '').toLowerCase().trim();
        const amt = Number(t.amount) || 0;
        if (t.type === 'deposit' && txUser && t.status !== 'Rejected') {
          recordEarliestActivation(txUser, t.timestamp, t.createdAt);
          return;
        }
        if (txUser !== norm || amt <= 0 || t.status === 'Rejected') return;
        const isToday = String(t.timestamp || '').slice(0, 10) === todayIso;
        if (t.type === 'referral_bonus') {
          referralBonusFromTx += amt;
          if (isToday) todayReferralBonus += amt;
        } else if (t.type === 'milestone_reward') {
          milestoneRewardsClaimed += amt;
          if (isToday) todayMilestoneBonus += amt;
          if (t.milestoneId) {
            claimedMilestoneIdsSet.add(String(t.milestoneId));
          } else {
            const matchId = d.id.match(/(m-[1-9])/);
            if (matchId) {
              claimedMilestoneIdsSet.add(matchId[1]);
            } else {
              const detailsStr = String(t.details || '');
              const lvlMatch = detailsStr.match(/Level\s+([1-9])/i);
              if (lvlMatch) claimedMilestoneIdsSet.add(`m-${lvlMatch[1]}`);
            }
          }
        }
      });
    } catch (txErr) {
      console.warn('[Firestore bonus tx fetch notice]:', txErr);
    }

    // Attach immutable activationMs onto each resolved member
    referrals.forEach((r) => {
      const rAddr = (r.refereeAddress || r.address || '').toLowerCase().trim();
      if (r.hasActiveMining) {
        r.activationMs =
          userActivationMap.get(rAddr) ??
          userCycleFallbackMap.get(rAddr) ??
          pickEarliestValidTimestamp(r.createdAt, r.joinedAt);
      } else {
        r.activationMs = null;
      }
    });

    const userHasActive = activeMinersSet.has(norm);
    const userActivationMs = userHasActive
      ? (userActivationMap.get(norm) ?? userCycleFallbackMap.get(norm) ?? null)
      : null;

    const doubleBonusStatus = computeDoubleBonusStatus({
      promoEnabled: doubleBonusPromoEnabled,
      userActivationMs,
      hasActiveMining: userHasActive,
      activeDirectCount: activeDirectPartners,
      activeL2Count: activeLevelCounts[2] || 0,
      members: referrals.map((r) => ({
        tier: r.tier,
        hasActiveMining: Boolean(r.hasActiveMining),
        activationMs: r.activationMs,
      })),
    });

    const edgeCommTotal = referrals
      .filter((r) => r.tier === 1)
      .reduce((sum, r) => sum + (Number(r.commissionUsdt) || 0), 0);
    const referralBonusTotal = +Math.max(edgeCommTotal, referralBonusFromTx).toFixed(2);
    const todayEarning = +(todayReferralBonus + todayMilestoneBonus).toFixed(2);
    const unlockedReferralLevels = Math.min(MAX_REFERRAL_PAYOUT_LEVEL, activeDirectPartners);
    const hashrateInfo = calculateHashrateFromActiveStats(
      activeLevelCounts,
      activeTotalPartners,
      targetUserDoc
    );

    return {
      directPartners,
      downlinePartners,
      totalPartners,
      activeDirectPartners,
      activeDownlinePartners,
      activeTotalPartners,
      levelCounts,
      activeLevelCounts,
      referrals,
      referralBonusTotal,
      todayReferralBonus: +todayReferralBonus.toFixed(2),
      todayMilestoneBonus: +todayMilestoneBonus.toFixed(2),
      todayEarning,
      unlockedReferralLevels,
      milestoneRewardsClaimed: +milestoneRewardsClaimed.toFixed(2),
      claimedMilestoneIds: Array.from(claimedMilestoneIdsSet),
      hashrateInfo,
      doubleBonusStatus,
    };
  } catch (err: any) {
    console.warn('[Firestore Referral Stats Handled]:', err?.message || err);
    return emptyStats;
  }
}

/**
 * Idempotently record a claimed milestone reward (including Double Bonus payouts)
 * directly in Firestore under deterministic doc ID `milestone_{normAddr}_{milestoneId}`.
 * Guarantees each wallet can claim each milestone level at most once.
 */
export async function recordMilestoneClaimInFirestore(params: {
  walletAddress: string;
  milestoneId: string;
  milestoneLabel: string;
  amountUsd: number;
  txHash: string;
  doubleBonusApplied?: boolean;
}): Promise<{ recorded: boolean; alreadyClaimed: boolean }> {
  try {
    const norm = (params.walletAddress || '').toLowerCase().trim();
    const mId = (params.milestoneId || '').toLowerCase().trim();
    if (!norm.startsWith('0x') || !mId || params.amountUsd <= 0) {
      return { recorded: false, alreadyClaimed: false };
    }
    const docId = `milestone_${norm}_${mId}`;
    const ref = doc(db, 'transactions', docId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return { recorded: false, alreadyClaimed: true };
    }
    await setDoc(ref, {
      id: docId,
      userAddress: params.walletAddress,
      type: 'milestone_reward',
      milestoneId: mId,
      amount: params.amountUsd,
      currency: 'USDT',
      status: 'Confirmed',
      doubleBonusApplied: Boolean(params.doubleBonusApplied),
      details: params.doubleBonusApplied
        ? `Team Career Milestone (${params.milestoneLabel}) — 2X Double Bonus Earned`
        : `Team Career Milestone (${params.milestoneLabel}) Earned`,
      txHash: params.txHash,
      timestamp: new Date().toISOString(),
    });
    return { recorded: true, alreadyClaimed: false };
  } catch (err) {
    console.warn('[Firestore milestone claim write notice]:', err);
    return { recorded: false, alreadyClaimed: false };
  }
}
