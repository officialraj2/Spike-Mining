import React, { useState, useEffect } from 'react';
import { TEAM_MILESTONE_TIERS } from '../../data/mockData';
import { TeamRewardMilestonesSection } from '../TeamRewardMilestonesSection';
import { HashrateLevelInfo, TeamMilestoneTier } from '../../types';
import { getReferralsFromFirestore } from '../../services/firestoreReferrals';
import { submitWithdrawalRequest, getUserWithdrawals } from '../../services/firestoreWithdrawals';
import {
  DoubleBonusStatus,
  computeDoubleBonusStatus,
  resolveMilestoneRewardUsd,
  formatPromoCountdown,
} from '../../utils/doubleBonusPromo';

export interface WithdrawalItem {
  id: string;
  userAddress: string;
  destinationAddress: string;
  amount: number;
  source?: string;
  milestoneLabel?: string;
  status: 'pending' | 'approved' | 'rejected';
  txHash?: string;
  adminNote?: string;
  requestedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface ReferralStatsData {
  directPartners: number;
  downlinePartners: number;
  totalPartners: number;
  activeDirectPartners?: number;
  activeDownlinePartners?: number;
  activeTotalPartners?: number;
  totalCommissions: number;
  referralBonusTotal?: number;
  todayReferralBonus?: number;
  todayMilestoneBonus?: number;
  todayEarning?: number;
  unlockedReferralLevels?: number;
  levelCounts?: Record<number, number>;
  activeLevelCounts?: Record<number, number>;
  milestoneRewardsClaimed?: number;
  claimedMilestoneIds?: string[];
  doubleBonusStatus?: DoubleBonusStatus;
  withdrawals?: WithdrawalItem[];
  pendingWithdrawalsAmount?: number;
  approvedWithdrawalsAmount?: number;
  referrals: Array<{
    id: string;
    referrerAddress: string;
    refereeAddress: string;
    tier: number;
    commissionUsdt: number;
    volumeUsdt: number;
    createdAt: string;
    hasActiveMining?: boolean;
  }>;
  referredBy?: string | null;
}

interface ReferralsViewProps {
  walletAddress: string;
  hashrateInfo?: HashrateLevelInfo | null;
  onCopyText: (text: string) => void;
  onClaimReferralRewards: (amount: number, label?: string, milestoneId?: string, doubleBonusApplied?: boolean) => void;
  referralStats?: ReferralStatsData;
  onBindSponsor?: (codeOrAddr: string) => Promise<boolean>;
  onOpenVerificationModal?: (code?: string) => void;
  hasActiveMining?: boolean;
  onOpenDepositModal?: () => void;
  readOnly?: boolean;
}

export const ReferralsView: React.FC<ReferralsViewProps> = ({
  walletAddress,
  hashrateInfo,
  onCopyText,
  onClaimReferralRewards,
  referralStats,
  onBindSponsor,
  onOpenVerificationModal,
  hasActiveMining = false,
  onOpenDepositModal,
  readOnly = false,
}) => {
  const normAddr = walletAddress ? walletAddress.toLowerCase() : '';
  const shortAddr = walletAddress ? walletAddress.slice(2, 8).toUpperCase() : 'USER';
  const refCode = `SPK-${shortAddr}`;

  // Automatically register and sync this connected wallet as an active sponsor on the backend
  useEffect(() => {
    if (!readOnly && walletAddress && walletAddress.startsWith('0x')) {
      fetch('/api/referrals/sync-sponsor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: walletAddress, referralCode: refCode }),
      }).catch(() => {});
    }
  }, [walletAddress, refCode, readOnly]);

  // Official Production Referral Link (spikenodes.com - 100% Live, SSL Secured)
  const productionRefLink = walletAddress
    ? `https://spikenodes.com/?ref=${refCode}&sponsor=${walletAddress}`
    : `https://spikenodes.com/?ref=${refCode}`;

  const activeLinkToCopy = productionRefLink;

  const [copied, setCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);

  // Local real-time synchronized stats
  const [localStats, setLocalStats] = useState<ReferralStatsData | null>(referralStats || null);
  const [isSyncingStats, setIsSyncingStats] = useState<boolean>(false);

  useEffect(() => {
    if (referralStats) {
      setLocalStats(referralStats);
    }
  }, [referralStats]);

  // Real-time synchronization callback with backend stratum database & Cloud Firestore fallback
  const refreshLiveStats = React.useCallback(async () => {
    if (!walletAddress || !walletAddress.startsWith('0x')) return;
    let baseStats: any = null;
    try {
      const res = await fetch(`/api/referrals/stats/${walletAddress}`);
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        if (data && data.stats) {
          baseStats = data.stats;
        }
      }
    } catch {}

    // Resilient Firestore query: ensure all direct & downline partners from Firestore are seamlessly accounted for
    try {
      const fsData = await getReferralsFromFirestore(walletAddress);
      if (fsData && (fsData.directPartners > 0 || fsData.downlinePartners > 0 || fsData.referralBonusTotal > 0 || fsData.milestoneRewardsClaimed > 0)) {
        if (!baseStats) {
          baseStats = {
            address: walletAddress,
            directPartners: fsData.directPartners,
            downlinePartners: fsData.downlinePartners,
            totalPartners: fsData.totalPartners,
            activeDirectPartners: fsData.activeDirectPartners || 0,
            activeDownlinePartners: fsData.activeDownlinePartners || 0,
            activeTotalPartners: fsData.activeTotalPartners || 0,
            totalCommissions: +((fsData.referralBonusTotal || 0) + (fsData.milestoneRewardsClaimed || 0)).toFixed(2),
            referralBonusTotal: fsData.referralBonusTotal || 0,
            todayReferralBonus: fsData.todayReferralBonus || 0,
            todayMilestoneBonus: fsData.todayMilestoneBonus || 0,
            todayEarning: fsData.todayEarning || 0,
            unlockedReferralLevels: fsData.unlockedReferralLevels ?? Math.min(8, fsData.activeDirectPartners || 0),
            milestoneRewardsClaimed: fsData.milestoneRewardsClaimed || 0,
            claimedMilestoneIds: fsData.claimedMilestoneIds || [],
            doubleBonusStatus: fsData.doubleBonusStatus,
            levelCounts: fsData.levelCounts,
            activeLevelCounts: fsData.activeLevelCounts,
            referrals: fsData.referrals.map((r, i) => ({
              id: r.id || `fs_${i}`,
              refereeAddress: r.refereeAddress || (r as any).address,
              referrerAddress: walletAddress,
              address: r.refereeAddress || (r as any).address,
              tier: r.tier || 1,
              joinedAt: r.joinedAt || r.createdAt || new Date().toISOString(),
              createdAt: r.createdAt || r.joinedAt || new Date().toISOString(),
              hasActiveMining: Boolean(r.hasActiveMining),
              volumeUsdt: r.volumeUsdt || 150,
              commissionUsdt: r.commissionUsdt || 0,
            })),
          };
        } else {
          const directCount = Math.max(baseStats.directPartners || 0, fsData.directPartners);
          const downlineCount = Math.max(baseStats.downlinePartners || 0, fsData.downlinePartners);
          const totalCount = Math.max(baseStats.totalPartners || 0, directCount + downlineCount);
          baseStats.directPartners = directCount;
          baseStats.downlinePartners = downlineCount;
          baseStats.totalPartners = totalCount;
          baseStats.referralBonusTotal = Math.max(baseStats.referralBonusTotal || 0, fsData.referralBonusTotal || 0);
          baseStats.todayReferralBonus = Math.max(baseStats.todayReferralBonus || 0, fsData.todayReferralBonus || 0);
          baseStats.todayMilestoneBonus = Math.max(baseStats.todayMilestoneBonus || 0, fsData.todayMilestoneBonus || 0);
          baseStats.todayEarning = Math.max(baseStats.todayEarning || 0, fsData.todayEarning || 0);
          const mergedActiveDirects = Math.max(baseStats.activeDirectPartners || 0, fsData.activeDirectPartners || 0);
          const mergedActiveDownline = Math.max(baseStats.activeDownlinePartners || 0, fsData.activeDownlinePartners || 0);
          baseStats.activeDirectPartners = mergedActiveDirects;
          baseStats.activeDownlinePartners = mergedActiveDownline;
          baseStats.activeTotalPartners = mergedActiveDirects + mergedActiveDownline;
          baseStats.unlockedReferralLevels = Math.min(8, mergedActiveDirects);
          baseStats.milestoneRewardsClaimed = Math.max(baseStats.milestoneRewardsClaimed || 0, fsData.milestoneRewardsClaimed || 0);
          baseStats.claimedMilestoneIds = Array.from(new Set([...(baseStats.claimedMilestoneIds || []), ...(fsData.claimedMilestoneIds || [])]));
          if (fsData.doubleBonusStatus) {
            baseStats.doubleBonusStatus = fsData.doubleBonusStatus;
          }
          baseStats.activeLevelCounts = baseStats.activeLevelCounts || fsData.activeLevelCounts;
          baseStats.levelCounts = {
            1: Math.max(baseStats.levelCounts?.[1] || 0, fsData.levelCounts?.[1] || directCount),
            2: Math.max(baseStats.levelCounts?.[2] || 0, fsData.levelCounts?.[2] || 0),
            3: Math.max(baseStats.levelCounts?.[3] || 0, fsData.levelCounts?.[3] || 0),
            4: Math.max(baseStats.levelCounts?.[4] || 0, fsData.levelCounts?.[4] || 0),
            5: Math.max(baseStats.levelCounts?.[5] || 0, fsData.levelCounts?.[5] || 0),
            6: Math.max(baseStats.levelCounts?.[6] || 0, fsData.levelCounts?.[6] || 0),
            7: Math.max(baseStats.levelCounts?.[7] || 0, fsData.levelCounts?.[7] || 0),
            8: Math.max(baseStats.levelCounts?.[8] || 0, fsData.levelCounts?.[8] || 0),
            9: Math.max(baseStats.levelCounts?.[9] || 0, fsData.levelCounts?.[9] || 0),
          };
          const existingRefs = baseStats.referrals || [];
          const refMap = new Map();
          existingRefs.forEach((r: any) => refMap.set((r.refereeAddress || r.address || '').toLowerCase(), r));
          fsData.referrals.forEach((r: any) => {
            const a = (r.refereeAddress || r.address || '').toLowerCase();
            if (!refMap.has(a)) {
              refMap.set(a, {
                id: r.id,
                refereeAddress: r.refereeAddress || r.address,
                referrerAddress: walletAddress,
                address: r.refereeAddress || r.address,
                tier: r.tier || 1,
                joinedAt: r.joinedAt || r.createdAt || new Date().toISOString(),
                createdAt: r.createdAt || r.joinedAt || new Date().toISOString(),
                hasActiveMining: Boolean(r.hasActiveMining),
                volumeUsdt: r.volumeUsdt || 150,
                commissionUsdt: r.commissionUsdt || 0,
              });
            } else {
              const existing = refMap.get(a);
              if (r.hasActiveMining) {
                existing.hasActiveMining = true;
              }
            }
          });
          baseStats.referrals = Array.from(refMap.values()).sort((a: any, b: any) => {
            const timeA = new Date(a.createdAt || a.joinedAt || 0).getTime();
            const timeB = new Date(b.createdAt || b.joinedAt || 0).getTime();
            return timeB - timeA;
          });
        }
      }
    } catch {}

    if (baseStats) {
      setLocalStats(baseStats);
      try {
        localStorage.setItem(`spike_referral_stats_${walletAddress.toLowerCase()}`, JSON.stringify(baseStats));
      } catch {}
    }
  }, [walletAddress]);

  // Withdrawal Modal State & User Request Management
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState<string>('');
  const [withdrawAddress, setWithdrawAddress] = useState<string>(walletAddress || '');
  const [isSubmittingWithdraw, setIsSubmittingWithdraw] = useState(false);
  const [withdrawMessage, setWithdrawMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [activeWithdrawals, setActiveWithdrawals] = useState<WithdrawalItem[]>(() => {
    try {
      if (walletAddress) {
        const cached = localStorage.getItem(`spike_withdrawals_${walletAddress.toLowerCase()}`);
        if (cached) return JSON.parse(cached);
      }
    } catch {}
    return [];
  });

  // Fetch user's withdrawal requests from Cloud Firestore, API & local cache
  const fetchUserWithdrawals = React.useCallback(async () => {
    if (!walletAddress || !walletAddress.startsWith('0x')) return;
    try {
      const records = await getUserWithdrawals(walletAddress);
      if (Array.isArray(records)) {
        setActiveWithdrawals(records as any);
      }
    } catch {}
  }, [walletAddress]);

  // Auto-sync on mount, on wallet change, on window focus, and on background periodic intervals
  useEffect(() => {
    refreshLiveStats();
    fetchUserWithdrawals();

    // Fast live poll every 2 seconds so partner joins and withdrawal changes reflect instantly
    const interval = setInterval(() => {
      refreshLiveStats();
      fetchUserWithdrawals();
    }, 2000);

    const handlePartnerEvent = () => {
      refreshLiveStats();
      fetchUserWithdrawals();
    };
    const handleWithdrawalEvent = (e: Event) => {
      const ce = e as CustomEvent;
      if (ce.detail?.request) {
        setActiveWithdrawals((prev) => {
          const req = ce.detail.request;
          const updated = [req, ...prev.filter((w) => w.id !== req.id)];
          if (walletAddress) {
            try {
              localStorage.setItem(`spike_withdrawals_${walletAddress.toLowerCase()}`, JSON.stringify(updated));
            } catch {}
          }
          return updated;
        });
      }
      refreshLiveStats();
      fetchUserWithdrawals();
    };
    window.addEventListener('spike_partner_registered', handlePartnerEvent);
    window.addEventListener('spike_withdrawal_updated', handleWithdrawalEvent);
    window.addEventListener('spike_balance_updated', handlePartnerEvent);
    window.addEventListener('spike_milestone_claimed', handlePartnerEvent);
    window.addEventListener('focus', () => {
      refreshLiveStats();
      fetchUserWithdrawals();
    });

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key && (e.key.includes('spike_referral') || e.key.includes('spike_bal') || e.key.includes('spike_withdraw'))) {
        refreshLiveStats();
        fetchUserWithdrawals();
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // Cross-tab real-time sync channel
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('spike_referral_live_sync');
      bc.onmessage = () => {
        refreshLiveStats();
        fetchUserWithdrawals();
      };
    } catch {}

    return () => {
      clearInterval(interval);
      window.removeEventListener('spike_partner_registered', handlePartnerEvent);
      window.removeEventListener('spike_withdrawal_updated', handleWithdrawalEvent);
      window.removeEventListener('spike_balance_updated', handlePartnerEvent);
      window.removeEventListener('spike_milestone_claimed', handlePartnerEvent);
      window.removeEventListener('storage', handleStorageChange);
      if (bc) {
        try { bc.close(); } catch {}
      }
    };
  }, [refreshLiveStats, fetchUserWithdrawals, walletAddress]);

  // Track claimed milestone IDs per wallet
  const storageKey = `spike_claimed_milestones_${walletAddress || 'default'}`;
  const [claimedMilestones, setClaimedMilestones] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const currentStatsSnapshot = localStats || referralStats;
  const serverClaimedIds = currentStatsSnapshot?.claimedMilestoneIds;
  React.useEffect(() => {
    try {
      const sIds = Array.isArray(serverClaimedIds) ? serverClaimedIds : [];
      const activeDir = typeof currentStatsSnapshot?.activeDirectPartners === 'number' ? currentStatsSnapshot.activeDirectPartners : 0;
      const activeL2 = currentStatsSnapshot?.activeLevelCounts?.[2] ?? 0;
      let parsed: string[] = [];
      if (hasActiveMining && (activeDir >= 10 || activeL2 >= 100 || sIds.length > 0)) {
        const saved = localStorage.getItem(`spike_claimed_milestones_${walletAddress || 'default'}`);
        parsed = saved ? JSON.parse(saved) : [];
      } else {
        try {
          localStorage.removeItem(`spike_claimed_milestones_${walletAddress || 'default'}`);
        } catch {}
      }
      setClaimedMilestones(Array.from(new Set([...parsed, ...sIds])));
    } catch {
      setClaimedMilestones(Array.isArray(serverClaimedIds) ? serverClaimedIds : []);
    }
    try {
      if (walletAddress) {
        const cached = localStorage.getItem(`spike_withdrawals_${walletAddress.toLowerCase()}`);
        if (cached) {
          setActiveWithdrawals(JSON.parse(cached));
        } else {
          setActiveWithdrawals([]);
        }
      } else {
        setActiveWithdrawals([]);
      }
    } catch {
      setActiveWithdrawals([]);
    }
  }, [walletAddress]);

  // Real-time calculated partners state from live stats
  const effectiveStats = localStats || referralStats;
  const directPartners = effectiveStats?.directPartners ?? 0;
  const downlinePartners = effectiveStats?.downlinePartners ?? 0;
  const totalTeamPartners = directPartners + downlinePartners;

  // Calculate total milestone reward sum claimed by this user from verified milestone tiers
  const claimedMilestoneRewardSum = TEAM_MILESTONE_TIERS
    .filter((m) => claimedMilestones.includes(m.id))
    .reduce((sum, m) => sum + m.rewardUsd, 0);

  const backendMilestonesClaimed = Number(effectiveStats?.milestoneRewardsClaimed || 0);
  const effectiveMilestoneSum = Math.max(claimedMilestoneRewardSum, backendMilestonesClaimed);

  // Strictly Milestone-only earnings (Referral Bonus is tracked & withdrawn separately in Withdrawal System)
  const totalEarnedUsdt = +effectiveMilestoneSum.toFixed(2);
  
  const referralsList = [...(effectiveStats?.referrals || [])].sort((a: any, b: any) => {
    const timeA = new Date(a.createdAt || a.joinedAt || a.timestamp || 0).getTime();
    const timeB = new Date(b.createdAt || b.joinedAt || b.timestamp || 0).getTime();
    return timeB - timeA; // Newest joining strictly at the top (upper)
  });
  const rawSponsor = effectiveStats?.referredBy || null;
  const isSelfSponsor = Boolean(
    rawSponsor &&
    walletAddress &&
    (rawSponsor.toLowerCase() === walletAddress.toLowerCase() ||
     rawSponsor.toLowerCase() === refCode.toLowerCase() ||
     rawSponsor.toLowerCase().replace(/^(spike-|spk-)/i, '') === walletAddress.toLowerCase().slice(2, 8))
  );
  const activeSponsor = isSelfSponsor ? null : rawSponsor;

  // Keep withdrawAddress synced with connected wallet
  useEffect(() => {
    if (walletAddress) {
      setWithdrawAddress(walletAddress);
    }
  }, [walletAddress]);

  // Strictly Milestone-only withdrawals (exclude 8-level referral_bonus withdrawals)
  const milestoneWithdrawals = activeWithdrawals.filter((w) => w.source !== 'referral_bonus');
  const pendingAmount = milestoneWithdrawals
    .filter((w) => w.status === 'pending')
    .reduce((sum, w) => sum + (Number(w.amount) || 0), 0);
  const approvedAmount = milestoneWithdrawals
    .filter((w) => w.status === 'approved')
    .reduce((sum, w) => sum + (Number(w.amount) || 0), 0);

  const totalWithdrawnAndPending = +(pendingAmount + approvedAmount).toFixed(2);

  // Available milestone rewards to withdraw: Strictly Milestone Earned minus Milestone Withdrawals
  const availableToWithdraw = Math.max(0, +(totalEarnedUsdt - totalWithdrawnAndPending).toFixed(2));

  const [claimSuccess, setClaimSuccess] = useState<string | null>(null);
  const [promoNowMs, setPromoNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setPromoNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const liveDoubleBonusStatus: DoubleBonusStatus =
    effectiveStats?.doubleBonusStatus ||
    computeDoubleBonusStatus({
      promoEnabled: true,
      nowMs: promoNowMs,
      hasActiveMining,
      activeDirectCount: effectiveStats?.activeDirectPartners ?? 0,
      activeL2Count: effectiveStats?.activeLevelCounts?.[2] ?? 0,
    });

  const isMilestoneLevelReached = (m: TeamMilestoneTier) => {
    if (!hasActiveMining) return false;
    const lvl = m.level || 1;
    const activeCountAtLevel = effectiveStats?.activeLevelCounts?.[lvl] ?? (lvl === 1 ? (effectiveStats?.activeDirectPartners ?? 0) : 0);
    return activeCountAtLevel >= m.partnersRequired;
  };

  const nextClaimable = TEAM_MILESTONE_TIERS.find(
    (m) => isMilestoneLevelReached(m) && !claimedMilestones.includes(m.id)
  );

  // Career progression calculations for visual milestone progress bar
  const achievedMilestones = TEAM_MILESTONE_TIERS.filter((m) => isMilestoneLevelReached(m));
  const currentAchievedTier = achievedMilestones.length > 0 ? achievedMilestones[achievedMilestones.length - 1] : null;
  const nextTargetTier = TEAM_MILESTONE_TIERS.find((m) => !isMilestoneLevelReached(m)) || null;

  const targetLevelNum = nextTargetTier?.level ?? 1;
  const activeDirectCount = effectiveStats?.activeDirectPartners ?? 0;
  const activeDownlineCount = effectiveStats?.activeDownlinePartners ?? 0;
  const activeTotalTeamCount = effectiveStats?.activeTotalPartners ?? 0;

  // Level 1 measures direct partners; Level 2..9 measures count at that level (or total downline)
  const currentMetricCountForNext = targetLevelNum === 1
    ? activeDirectCount
    : (effectiveStats?.activeLevelCounts?.[targetLevelNum] ?? activeTotalTeamCount);

  const targetPartnersRequired = nextTargetTier?.partnersRequired ?? 10;
  const milestoneProgressPct = nextTargetTier
    ? Math.min(100, Math.max(0, Math.round((currentMetricCountForNext / targetPartnersRequired) * 100)))
    : 100;
  const remainingPartnersForNext = nextTargetTier
    ? Math.max(0, targetPartnersRequired - currentMetricCountForNext)
    : 0;

  const handleCopy = () => {
    onCopyText(activeLinkToCopy);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleClaimMilestone = (
    amountUsd: number,
    milestoneLabel: string,
    explicitMilestoneId?: string,
    explicitDoubleApplied?: boolean
  ) => {
    if (!hasActiveMining) return;
    const milestoneId =
      explicitMilestoneId ||
      nextClaimable?.id ||
      TEAM_MILESTONE_TIERS.find((m) => m.label === milestoneLabel)?.id ||
      '';
    const targetMilestone = TEAM_MILESTONE_TIERS.find((m) => m.id === milestoneId);
    if (!targetMilestone || !isMilestoneLevelReached(targetMilestone)) return;
    if (claimedMilestones.includes(milestoneId)) return;

    const resolved = resolveMilestoneRewardUsd(milestoneId, targetMilestone.rewardUsd, liveDoubleBonusStatus);
    const finalAmount = explicitDoubleApplied ? amountUsd : Math.max(amountUsd, resolved.rewardUsd);
    const isDouble = Boolean(explicitDoubleApplied || resolved.isDoubleApplied);

    onClaimReferralRewards(finalAmount, milestoneLabel, milestoneId, isDouble);
    setClaimSuccess(milestoneLabel);
    const updatedMilestones = [...claimedMilestones, milestoneId];
    setClaimedMilestones(updatedMilestones);
    try { localStorage.setItem(storageKey, JSON.stringify(updatedMilestones)); } catch {}

    const newBaseSum = TEAM_MILESTONE_TIERS
      .filter((m) => updatedMilestones.includes(m.id))
      .reduce((sum, m) => sum + m.rewardUsd, 0);

    setLocalStats((prev) => {
      if (!prev) return null;
      const updatedMilestoneClaimed = +Math.max(
        Number(prev.milestoneRewardsClaimed || 0) + finalAmount,
        newBaseSum
      ).toFixed(2);
      const prevIds = Array.isArray(prev.claimedMilestoneIds) ? prev.claimedMilestoneIds : [];
      return {
        ...prev,
        totalCommissions: +(updatedMilestoneClaimed + Number(prev.referralBonusTotal || 0)).toFixed(2),
        milestoneRewardsClaimed: updatedMilestoneClaimed,
        claimedMilestoneIds: Array.from(new Set([...prevIds, milestoneId])),
      };
    });

    setTimeout(() => setClaimSuccess(null), 3500);
  };

  // Submit withdrawal request to backend & Admin Panel
  const handleExecuteWithdrawalRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(withdrawAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setWithdrawMessage({ text: 'Please enter a valid withdrawal amount.', type: 'error' });
      return;
    }
    if (amountNum > availableToWithdraw) {
      setWithdrawMessage({
        text: `Amount exceeds available reward balance (${availableToWithdraw.toFixed(2)} USDT available).`,
        type: 'error',
      });
      return;
    }
    const dest = (walletAddress || withdrawAddress || '').trim();
    if (!walletAddress || !dest.startsWith('0x') || dest.length !== 42) {
      setWithdrawMessage({ text: 'Please connect your Web3 wallet extension to withdraw. Destination is strictly locked to your connected wallet.', type: 'error' });
      return;
    }

    setIsSubmittingWithdraw(true);
    setWithdrawMessage(null);
    try {
      const result = await submitWithdrawalRequest({
        userAddress: walletAddress,
        destinationAddress: dest,
        amount: amountNum,
        source: 'milestone_reward',
        milestoneLabel: 'Team Milestone Career Rewards',
      });

      if (result && result.success && result.request) {
        const submittedReq = result.request as any;

        // Immediately update activeWithdrawals state so calculations stick immediately with 0 delay!
        const nextList = [submittedReq, ...activeWithdrawals.filter((w) => w.id !== submittedReq.id)];
        setActiveWithdrawals(nextList);

        const newRemaining = Math.max(0, +(availableToWithdraw - amountNum).toFixed(2));
        setWithdrawMessage({
          text: `✓ Withdrawal of ${amountNum.toFixed(2)} USDT submitted! Remaining available balance: ${newRemaining.toFixed(2)} USDT. Sent to Nodescan review for approval.`,
          type: 'success',
        });
        setWithdrawAmount('');
        refreshLiveStats();
        setTimeout(() => {
          setIsWithdrawModalOpen(false);
          setWithdrawMessage(null);
        }, 2500);
      } else {
        setWithdrawMessage({ text: result?.error || 'Failed to submit withdrawal request.', type: 'error' });
      }
    } catch (err: any) {
      setWithdrawMessage({ text: err?.message || 'Error submitting request. Please try again.', type: 'error' });
    } finally {
      setIsSubmittingWithdraw(false);
    }
  };

  return (
    <div className="flex flex-col w-full space-y-6 md:space-y-8 pb-12">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.16em] text-[#00F0FF]">
            SPIKE Team-Based Reward Program
          </span>
          <h1 className="text-2xl md:text-3xl font-black font-headline text-white tracking-tight mt-0.5">
            Build the Team. Unlock the Reward.
          </h1>
          <p className="text-xs md:text-sm text-[#94a3b8] mt-0.5">
            Grow your network, reach team milestones, and unlock higher USDT rewards.
          </p>
        </div>

        {nextClaimable && (() => {
          const nextPromo = resolveMilestoneRewardUsd(nextClaimable.id, nextClaimable.rewardUsd, liveDoubleBonusStatus);
          const nextRewardText = nextPromo.isDoubleApplied ? `$${nextPromo.rewardUsd}` : nextClaimable.rewardFormatted;
          return (
            <button
              onClick={() => {
                handleClaimMilestone(nextPromo.rewardUsd, nextClaimable.label, nextClaimable.id, nextPromo.isDoubleApplied);
              }}
              className="bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] text-[#0A0F1D] font-headline font-black text-xs px-5 py-3 rounded-xl transition-all flex items-center gap-2 self-start md:self-auto shadow-[0_0_22px_rgba(212,175,55,0.45)] hover:scale-105 active:scale-95 tracking-wide shrink-0 animate-pulse cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">payments</span>
              <span>
                {claimSuccess
                  ? 'Claimed Successfully!'
                  : `Claim ${nextClaimable.label}${nextPromo.isDoubleApplied ? ' 2X' : ''} (+${nextRewardText} USDT)`}
              </span>
            </button>
          );
        })()}
      </div>

        {/* Referral Link & Code Box (Enhanced with Outer Glow and Shadow Animation) */}
      <div className="bg-gradient-to-b from-[#0e2338] via-[#091b2c] to-[#051320] rounded-2xl p-5 md:p-6 border-2 border-[#00F0FF]/55 shadow-[0_0_35px_rgba(0,240,255,0.32)] space-y-4 animate-box-glow-hybrid relative overflow-hidden transition-all duration-300 hover:shadow-[0_0_55px_rgba(0,240,255,0.5)]">
        {/* Ambient Corner Glow Accents */}
        <div className="absolute top-0 left-0 w-24 h-24 border-t-2 border-l-2 border-[#00F0FF]/60 rounded-tl-2xl pointer-events-none" />
        <div className="absolute top-0 right-0 w-24 h-24 border-t-2 border-r-2 border-[#00F0FF]/60 rounded-tr-2xl pointer-events-none" />
        <div className="absolute -top-10 -right-10 w-36 h-36 bg-[#00F0FF]/15 rounded-full blur-2xl pointer-events-none" />
        {/* Short Referral Link & Code Inputs */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base sm:text-lg font-bold font-headline text-white tracking-wide flex items-center gap-2">
                  <span className="material-symbols-outlined text-[#00F0FF] text-[22px]">share_location</span>
                  <span>Your Referral Link</span>
                </span>
                {!hasActiveMining && (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-headline font-bold text-[11px] flex items-center gap-1">
                    <span className="material-symbols-outlined text-[13px]">lock</span>
                    <span>LOCKED — ACTIVE MINING REQUIRED</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-body flex items-center gap-1.5 text-emerald-400 font-semibold">
                  <span className="material-symbols-outlined text-[15px]">verified</span>
                  <span>100% Live &amp; SSL Verified</span>
                </span>
              </div>
            </div>
            
            {hasActiveMining ? (
              <div className="mt-2.5 flex items-center gap-2 bg-gradient-to-r from-[#071626] via-[#0b2135] to-[#071626] border-2 border-[#00F0FF]/65 rounded-xl p-2.5 shadow-[0_0_30px_rgba(0,240,255,0.45)] animate-box-glow-cyan transition-all duration-300 relative overflow-hidden">
                <span className="material-symbols-outlined text-[#00F0FF] text-[20px] ml-1">link</span>
                <input
                  type="text"
                  readOnly
                  value={activeLinkToCopy}
                  className="bg-transparent text-white font-mono text-xs sm:text-sm truncate flex-1 tracking-tight border-none outline-none select-all min-w-0"
                />
                <button
                  onClick={handleCopy}
                  className="px-3.5 sm:px-4 py-2 rounded-lg bg-[#00F0FF] text-[#0A0F1D] font-bold text-xs font-headline hover:bg-[#7df4ff] transition-all flex items-center gap-1.5 shrink-0 tracking-wide shadow-[0_0_15px_rgba(0,240,255,0.3)] active:scale-95 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {copied ? 'check' : 'content_copy'}
                  </span>
                  <span>{copied ? 'Copied!' : 'Copy Link'}</span>
                </button>

                {/* Direct Open / Test Button */}
                <a
                  href={activeLinkToCopy}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-lg bg-[#1c2b3b] hover:bg-[#273647] text-white hover:text-[#00F0FF] transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                  title="Open production link in new tab to test"
                >
                  <span className="material-symbols-outlined text-[18px]">open_in_new</span>
                </a>

                {/* Native / Social Share Button */}
                <div className="relative">
                  <button
                    onClick={() => {
                      if (navigator.share) {
                        navigator.share({
                          title: 'Join SPIKE Decentralized Mining',
                          text: `Join my SPIKE mining team and earn team milestone rewards! Use code ${refCode}:`,
                          url: activeLinkToCopy,
                        }).catch(() => {});
                      } else {
                        setShowShareMenu(!showShareMenu);
                      }
                    }}
                    className="p-2 rounded-lg bg-[#1c2b3b] hover:bg-[#273647] text-white hover:text-[#00F0FF] transition-colors cursor-pointer"
                    title="Share production link"
                  >
                    <span className="material-symbols-outlined text-[18px]">share</span>
                  </button>

                  {showShareMenu && (
                    <div className="absolute right-0 top-full mt-2 z-30 w-52 bg-[#0d1624] border border-[#1c2b3b] rounded-xl p-2 shadow-xl space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          onCopyText(productionRefLink);
                          setCopied(true);
                          setShowShareMenu(false);
                          setTimeout(() => setCopied(false), 2000);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-white hover:bg-[#152335] rounded-lg transition-colors text-left cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px] text-[#00F0FF]">content_copy</span>
                        <span>Copy Production Link</span>
                      </button>
                      <div className="my-1 border-t border-[#1c2b3b]/70" />
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(`Join my SPIKE mining team and start earning with code ${refCode}!\n\n${productionRefLink}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-1.5 text-xs text-white hover:bg-[#152335] rounded-lg transition-colors"
                      >
                        <span>💬 WhatsApp</span>
                      </a>
                      <a
                        href={`https://t.me/share/url?url=${encodeURIComponent(productionRefLink)}&text=${encodeURIComponent(`Join my SPIKE mining team with code ${refCode}!`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-1.5 text-xs text-white hover:bg-[#152335] rounded-lg transition-colors"
                      >
                        <span>✈️ Telegram</span>
                      </a>
                      <a
                        href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`Join my @SpikeNodes mining team using code ${refCode}! ${productionRefLink}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-1.5 text-xs text-white hover:bg-[#152335] rounded-lg transition-colors"
                      >
                        <span>🐦 X / Twitter</span>
                      </a>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-2.5 p-3.5 bg-gradient-to-r from-amber-500/15 via-[#0b1724] to-amber-500/15 border-2 border-amber-500/50 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_0_28px_rgba(245,158,11,0.3)] animate-box-glow-amber transition-all">
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-amber-400 text-[24px]">lock_clock</span>
                  <div>
                    <div className="text-xs sm:text-sm font-headline font-bold text-white">
                      Referral Link Locked (20$ Package Required)
                    </div>
                    <div className="text-[11px] text-slate-300 font-sans mt-0.5">
                      To unlock your unique referral link and earn milestone rewards, activate your mining node by depositing <strong>20$ USDT</strong> to protocol treasury.
                    </div>
                  </div>
                </div>
                {onOpenDepositModal && (
                  <button
                    type="button"
                    onClick={onOpenDepositModal}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 font-headline font-extrabold text-xs shadow-[0_0_15px_rgba(245,158,11,0.35)] hover:brightness-110 active:scale-95 transition-all shrink-0 cursor-pointer flex items-center gap-1.5 justify-center"
                  >
                    <span className="material-symbols-outlined text-[16px]">bolt</span>
                    <span>Deposit 20$ to Unlock</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="md:w-64 p-3 rounded-xl bg-gradient-to-r from-[#071626] via-[#0d2238] to-[#071626] border-2 border-[#D4AF37]/60 shadow-[0_0_25px_rgba(212,175,55,0.35)] animate-box-glow-gold flex items-center justify-between shrink-0 transition-all">
            <div>
              <div className="text-xs text-slate-400 font-body font-semibold uppercase tracking-wider">Referral Code</div>
              <div className="text-base font-bold font-mono text-[#D4AF37] mt-0.5 tracking-wider">
                {hasActiveMining ? refCode : '•••••••'}
              </div>
            </div>
            {hasActiveMining ? (
              <button
                onClick={() => {
                  onCopyText(refCode);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#1c2b3b] hover:bg-[#273647] text-[#00F0FF] text-xs transition-colors flex items-center gap-1.5 font-headline font-bold cursor-pointer"
                title="Copy Code"
              >
                <span className="material-symbols-outlined text-[16px]">{copiedCode ? 'check' : 'content_copy'}</span>
                <span>{copiedCode ? 'Copied' : 'Copy'}</span>
              </button>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-mono font-bold flex items-center gap-1">
                <span className="material-symbols-outlined text-[13px]">lock</span>
                <span>Locked</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-gradient-to-b from-[#122130] to-[#081524] rounded-2xl p-5 border border-blue-500/30 relative overflow-hidden animate-box-glow-blue">
          <div className="flex items-center justify-between">
            <div className="text-xs text-slate-400 font-body font-semibold uppercase tracking-wider">
              Total Team Partners
            </div>
            <button
              onClick={() => {
                setIsSyncingStats(true);
                refreshLiveStats().finally(() => setTimeout(() => setIsSyncingStats(false), 500));
              }}
              className="text-xs font-body font-semibold text-[#00F0FF] hover:text-white flex items-center gap-1.5 transition-colors px-2 py-0.5 rounded-lg bg-[#0a0f1d] border border-[#1c2b3b] cursor-pointer"
              title="Click to sync latest referral team count"
            >
              <span className={`material-symbols-outlined text-[14px] ${isSyncingStats ? 'animate-spin' : ''}`}>sync</span>
              <span className="hidden xs:inline">Live Sync</span>
            </button>
          </div>
          <div className="text-3xl font-extrabold font-headline text-white mt-1.5 tabular-nums tracking-tight">
            {totalTeamPartners}
          </div>
          <div className="text-xs text-[#7df4ff] font-body mt-1 font-medium flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>{totalTeamPartners} Active Partners in Network</span>
          </div>
        </div>

        <div className="bg-gradient-to-b from-[#122130] to-[#081524] rounded-2xl p-5 border border-purple-500/30 animate-box-glow-purple">
          <div className="text-xs text-slate-400 font-body font-semibold uppercase tracking-wider">Direct Partners</div>
          <div className="text-3xl font-extrabold font-headline text-[#00F0FF] mt-1.5 tabular-nums tracking-tight">
            {directPartners}
          </div>
          <div className="text-xs text-slate-400 font-body mt-1">
            {downlinePartners > 0 ? `+${downlinePartners} Downline partners` : 'Direct team contributors'}
          </div>
        </div>

        <div className="bg-gradient-to-b from-[#122130] to-[#081524] rounded-2xl p-5 border border-amber-500/40 flex flex-col justify-between shadow-sm relative overflow-hidden animate-box-glow-gold">
          <div>
            <div className="flex items-center justify-between">
              <div className="text-xs text-slate-400 font-body font-semibold uppercase tracking-wider">
                Available Reward Balance
              </div>
              <span className={`text-xs font-headline font-bold px-2 py-0.5 rounded border uppercase ${
                availableToWithdraw > 0
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : pendingAmount > 0
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30 animate-pulse'
                  : approvedAmount > 0
                  ? 'bg-[#00F0FF]/15 text-[#00F0FF] border-[#00F0FF]/30'
                  : 'bg-[#1c2b3b] text-[#94a3b8] border-[#1c2b3b]'
              }`}>
                {availableToWithdraw > 0
                  ? 'Withdrawable'
                  : pendingAmount > 0
                  ? 'In Review (0.00 Left)'
                  : approvedAmount > 0
                  ? 'Fully Withdrawn (0.00)'
                  : '0.00 Balance'}
              </span>
            </div>

            <div className="text-3xl font-extrabold font-headline mt-1.5 tabular-nums tracking-tight flex items-baseline gap-1.5">
              <span className={availableToWithdraw > 0 ? 'text-[#D4AF37]' : 'text-slate-300'}>
                {availableToWithdraw.toFixed(2)}
              </span>
              <span className="text-sm text-white font-semibold font-headline">USDT</span>
            </div>

            {/* Sub-label explaining exactly what user is seeing */}
            <p className="text-[11px] font-body mt-1 text-slate-400">
              {availableToWithdraw > 0
                ? totalWithdrawnAndPending > 0
                  ? `Remaining balance after $${totalWithdrawnAndPending.toFixed(2)} USDT withdrawn`
                  : 'Ready for withdrawal to your connected BSC wallet'
                : pendingAmount > 0
                ? `All $${totalEarnedUsdt.toFixed(2)} USDT in queue for admin review & payout`
                : approvedAmount > 0
                ? `All $${totalEarnedUsdt.toFixed(2)} USDT cleared & paid to your BSC wallet`
                : 'Unlock team milestones below to generate rewards'}
            </p>

            <div className="text-xs font-body mt-3 font-medium flex flex-col gap-1.5 text-slate-400 pt-2.5 border-t border-[#1c2b3b]/50">
              <div className="flex items-center justify-between">
                <span>Lifetime Milestones Earned:</span>
                <span className="text-white font-semibold font-mono">+{totalEarnedUsdt.toFixed(2)} USDT</span>
              </div>
              {approvedAmount > 0 && (
                <div className="flex items-center justify-between text-emerald-400">
                  <span className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">check_circle</span>
                    <span>Admin Cleared &amp; Sent:</span>
                  </span>
                  <span className="font-semibold font-mono font-bold">-${approvedAmount.toFixed(2)} USDT</span>
                </div>
              )}
              {pendingAmount > 0 && (
                <div className="flex items-center justify-between text-amber-400 animate-pulse">
                  <span className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">hourglass_top</span>
                    <span>Under Review:</span>
                  </span>
                  <span className="font-semibold font-mono font-bold">-${pendingAmount.toFixed(2)} USDT</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1 border-t border-[#1c2b3b]/30">
                <span className="text-slate-300 font-semibold">Remaining Available:</span>
                <span className={`font-mono font-bold ${availableToWithdraw > 0 ? 'text-[#D4AF37]' : 'text-slate-400'}`}>
                  ${availableToWithdraw.toFixed(2)} USDT
                </span>
              </div>
            </div>
          </div>

          {/* User Requested: Withdrawal Button directly below Total Earned */}
          <div className="mt-4 pt-3 border-t border-[#1c2b3b]">
            <button
              type="button"
              disabled={readOnly || availableToWithdraw <= 0}
              onClick={() => {
                if (readOnly || availableToWithdraw <= 0) return;
                setWithdrawAmount(String(availableToWithdraw));
                setWithdrawAddress(walletAddress || '');
                setIsWithdrawModalOpen(true);
              }}
              title={readOnly ? 'Disabled in Admin Cross-Verify Read-Only Mode' : undefined}
              className={`w-full py-2.5 px-3 rounded-xl font-headline font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 ${
                !readOnly && availableToWithdraw > 0
                  ? 'bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] hover:from-[#ffe088] hover:to-[#7df4ff] text-[#0A0F1D] shadow-[0_0_15px_rgba(212,175,55,0.35)] active:scale-95 cursor-pointer'
                  : 'bg-[#1c2b3b]/60 text-[#64748b] border border-[#1c2b3b] cursor-not-allowed opacity-80'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">account_balance_wallet</span>
              <span>
                {readOnly
                  ? `Read-Only Preview (${availableToWithdraw.toFixed(2)} USDT Available)`
                  : availableToWithdraw > 0
                  ? `Withdraw Rewards (${availableToWithdraw.toFixed(2)} USDT)`
                  : pendingAmount > 0
                  ? `Withdrawal In Review ($${pendingAmount.toFixed(2)} USDT)`
                  : approvedAmount > 0
                  ? 'All Rewards Cleared & Paid (0.00 USDT)'
                  : '0.00 USDT Available to Withdraw'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Visual Milestone Progression Card (Next Tier Progress) */}
      <div className="bg-gradient-to-b from-[#0e2133] via-[#091929] to-[#06121f] rounded-2xl p-5 md:p-6 border-2 border-[#00F0FF]/40 shadow-[0_0_30px_rgba(0,240,255,0.22)] relative overflow-hidden space-y-5 animate-box-glow-blue transition-all">
        {/* Decorative corner glows */}
        <div className="absolute -top-16 -right-16 w-48 h-48 bg-[#00F0FF]/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-16 -left-16 w-48 h-48 bg-[#D4AF37]/10 rounded-full blur-3xl pointer-events-none" />

        {/* Header: Current Tier -> Next Milestone Target */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-md bg-[#00F0FF]/15 border border-[#00F0FF]/30 font-mono text-[10px] font-bold tracking-wider text-[#00F0FF] uppercase flex items-center gap-1">
                <span className="material-symbols-outlined text-[13px]">trending_up</span>
                <span>Milestone Career Progression</span>
              </span>
              {!hasActiveMining && (
                <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] font-bold text-amber-300 uppercase flex items-center gap-1">
                  <span className="material-symbols-outlined text-[13px]">lock</span>
                  <span>20$ Deposit Required</span>
                </span>
              )}
            </div>
            <h3 className="text-xl md:text-2xl font-black font-headline text-white mt-1.5 flex items-center gap-2 flex-wrap">
              <span>{currentAchievedTier ? `${currentAchievedTier.label} Achieved` : 'Starting Tier (Cadet)'}</span>
              <span className="material-symbols-outlined text-[#00F0FF] text-[20px] animate-pulse">arrow_forward</span>
              <span className="text-[#D4AF37]">
                {nextTargetTier ? `Target: ${nextTargetTier.label} (${nextTargetTier.rewardFormatted} USDT)` : 'Grandmaster Rank'}
              </span>
            </h3>
          </div>
        </div>

        {/* Dual Metric Indicator Cards (Direct & Total Team Partners) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 relative z-10">
          {/* Metric 1: Direct Partners */}
          <div className="bg-[#071524]/90 rounded-xl p-3.5 border border-[#00F0FF]/25 hover:border-[#00F0FF]/40 transition-colors">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                <span className="material-symbols-outlined text-[16px] text-[#00F0FF]">person_add</span>
                <span>Direct Partners (L1)</span>
              </span>
              <span className="font-mono text-[11px] text-[#00F0FF]">{activeDirectCount} Active</span>
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <span className="text-2xl font-black font-headline text-white tabular-nums">
                {activeDirectCount}
                <span className="text-xs font-normal text-slate-400 ml-1">/ 10 target</span>
              </span>
              <span className={`text-[11px] font-headline font-bold px-2 py-0.5 rounded ${
                activeDirectCount >= 10
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-800 text-slate-400 border border-slate-700'
              }`}>
                {activeDirectCount >= 10 ? 'L1 Base Met' : `${Math.max(0, 10 - activeDirectCount)} needed`}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1.5 truncate">
              {directPartners} total registered direct partners
            </div>
          </div>

          {/* Metric 2: Total Team Partners (Downline) */}
          <div className="bg-[#071524]/90 rounded-xl p-3.5 border border-purple-500/25 hover:border-purple-500/40 transition-colors">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                <span className="material-symbols-outlined text-[16px] text-purple-400">hub</span>
                <span>Total Team Partners</span>
              </span>
              <span className="font-mono text-[11px] text-purple-300">{activeTotalTeamCount} Active</span>
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <span className="text-2xl font-black font-headline text-white tabular-nums">
                {activeTotalTeamCount}
                <span className="text-xs font-normal text-slate-400 ml-1">miners</span>
              </span>
              <span className="text-[11px] font-headline font-bold px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">
                {downlinePartners > 0 ? `+${downlinePartners} Downline` : 'Level 1 Base'}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1.5 truncate">
              {totalTeamPartners} total partners in network hierarchy
            </div>
          </div>

          {/* Metric 3: Next Tier Target Requirement */}
          <div className="bg-[#071524]/90 rounded-xl p-3.5 border border-amber-500/30 hover:border-amber-500/50 transition-colors">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span className="flex items-center gap-1.5 font-semibold text-amber-300">
                <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">military_tech</span>
                <span>Next Milestone Target</span>
              </span>
              <span className="font-mono text-[11px] text-[#D4AF37]">
                {nextTargetTier ? nextTargetTier.label : 'Max Level'}
              </span>
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <span className="text-2xl font-black font-headline text-[#D4AF37] tabular-nums">
                {nextTargetTier ? nextTargetTier.rewardFormatted : '$980,220'}
                <span className="text-xs font-normal text-slate-400 ml-1">USDT</span>
              </span>
              <span className="text-[11px] font-headline font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                {nextTargetTier ? `${targetPartnersRequired.toLocaleString()} req.` : 'Claimed'}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1.5 truncate">
              {nextTargetTier
                ? `${remainingPartnersForNext.toLocaleString()} more needed at Level ${targetLevelNum}`
                : 'All 9 career tiers completed!'}
            </div>
          </div>
        </div>

        {/* Visual Progress Bar Section */}
        <div className="space-y-2 relative z-10 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-1">
            <span className="font-headline font-bold text-white flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#00F0FF] animate-pulse" />
              <span>
                Progress toward {nextTargetTier ? `${nextTargetTier.label} (${nextTargetTier.rewardFormatted} USDT)` : 'Maximum Tier'}:
              </span>
              <span className="text-slate-400 font-normal font-sans">
                {currentMetricCountForNext.toLocaleString()} / {targetPartnersRequired.toLocaleString()} active nodes
              </span>
            </span>
            <div className="flex items-center gap-2 font-mono text-xs">
              <span className="text-slate-400">Current Completion:</span>
              <span className="font-black text-[#00F0FF] bg-[#00F0FF]/10 px-2 py-0.5 rounded border border-[#00F0FF]/30">
                {milestoneProgressPct}%
              </span>
            </div>
          </div>

          {/* High-tech glowing progress bar container */}
          <div className="relative w-full h-4 sm:h-5 bg-[#05101a] rounded-full p-0.5 border border-[#00F0FF]/35 shadow-[inset_0_2px_4px_rgba(0,0,0,0.7)] overflow-hidden">
            {/* Visual step tick dividers */}
            <div className="absolute inset-0 flex justify-between px-6 pointer-events-none opacity-20">
              <div className="w-[1px] h-full bg-slate-400" />
              <div className="w-[1px] h-full bg-slate-400" />
              <div className="w-[1px] h-full bg-slate-400" />
            </div>

            {/* Filled Animated Gradient Track */}
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#00F0FF] via-[#38bdf8] to-[#D4AF37] transition-all duration-700 ease-out relative shadow-[0_0_16px_rgba(0,240,255,0.7)] flex items-center justify-end"
              style={{ width: `${Math.max(milestoneProgressPct > 0 ? 3 : 0, Math.min(100, milestoneProgressPct))}%` }}
            >
              {/* Shimmer light animation overlay */}
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent animate-shimmer" />
              {milestoneProgressPct > 8 && (
                <span className="text-[10px] font-mono font-black text-slate-950 pr-1.5 select-none drop-shadow-sm">
                  {milestoneProgressPct}%
                </span>
              )}
            </div>
          </div>

          {/* Step markers scale */}
          <div className="flex justify-between text-[10px] font-mono text-slate-400 px-1 pt-0.5">
            <span>0% Start</span>
            <span>25%</span>
            <span>50% Midpoint</span>
            <span>75%</span>
            <span className="text-[#D4AF37] font-bold">100% ({nextTargetTier ? nextTargetTier.rewardFormatted : '$980k'})</span>
          </div>
        </div>
      </div>

      {/* New Year Double Bonus Offer Tracker (1 Jan – 30 Jan 2027 IST) */}
      {liveDoubleBonusStatus.isPromoEnabled && (
        <div className="space-y-4">
          {/* Standalone Highlighted Box: 2X Milestone Rewards */}
          <div className="relative overflow-hidden rounded-2xl border-2 border-[#D4AF37]/75 bg-gradient-to-br from-[#162b44] via-[#0b1c30] to-[#06121f] p-5 md:p-6 shadow-[0_0_32px_rgba(212,175,55,0.22),inset_0_1px_0_rgba(255,243,196,0.28)]">
            {/* Zero-blur luxury radial highlights (Android-smooth) */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 65% 80% at 15% 20%, rgba(212,175,55,0.24), transparent 62%), radial-gradient(ellipse 55% 75% at 90% 80%, rgba(0,240,255,0.14), transparent 60%)',
              }}
            />
            {/* Metallic top & bottom hairline accents */}
            <div className="pointer-events-none absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#f6dc88] to-transparent" />
            <div className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#D4AF37]/70 to-transparent" />
            {/* Corner medallion brackets */}
            <div className="pointer-events-none absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 border-[#f3d479]/85 rounded-tl-sm" />
            <div className="pointer-events-none absolute top-2 right-2 w-3.5 h-3.5 border-t-2 border-r-2 border-[#00F0FF]/65 rounded-tr-sm" />
            <div className="pointer-events-none absolute bottom-2 left-2 w-3.5 h-3.5 border-b-2 border-l-2 border-[#00F0FF]/65 rounded-bl-sm" />
            <div className="pointer-events-none absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 border-[#f3d479]/85 rounded-br-sm" />

            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="shrink-0 w-11 h-11 md:w-12 md:h-12 rounded-xl bg-gradient-to-br from-[#D4AF37]/30 via-[#D4AF37]/15 to-[#061524] border border-[#f3d479]/60 flex items-center justify-center shadow-[0_0_16px_rgba(212,175,55,0.28)]">
                  <span className="material-symbols-outlined text-[24px] md:text-[26px] text-[#f6dc88]">workspace_premium</span>
                </div>
                <div className="space-y-1">
                  <div className="text-[10px] md:text-[11px] font-headline font-semibold uppercase tracking-[0.26em] text-[#f6dc88]">
                    New Year Double Bonus Offer &nbsp;·&nbsp; 1 Jan – 30 Jan IST
                  </div>
                  <h3 className="text-2xl sm:text-[28px] md:text-[32px] font-luxury font-extrabold tracking-[0.04em] leading-tight bg-gradient-to-r from-[#fff8de] via-[#e6c151] to-[#f7da7c] bg-clip-text text-transparent">
                    2X Milestone Rewards
                  </h3>
                  <div className="text-[11px] md:text-xs font-body font-medium tracking-[0.08em] uppercase text-[#a8d0ef]">
                    Limited Time Exclusive Edition &nbsp;·&nbsp; New Jan-1+ Joinings
                  </div>
                </div>
              </div>

              <div className="shrink-0 rounded-xl bg-[#040e1a]/90 border border-[#00F0FF]/45 px-4 py-2.5 md:text-right shadow-[0_0_18px_rgba(0,240,255,0.14)]">
                <div className="text-[10px] font-headline font-semibold uppercase tracking-[0.22em] text-slate-300">
                  {promoNowMs < liveDoubleBonusStatus.promoStartMs
                    ? 'Offer Starts In'
                    : promoNowMs <= liveDoubleBonusStatus.promoEndMs
                    ? 'Offer Ends In'
                    : 'Offer Status'}
                </div>
                <div className="text-lg md:text-xl font-headline font-bold tracking-[0.06em] text-[#00F0FF] tabular-nums mt-0.5">
                  {promoNowMs < liveDoubleBonusStatus.promoStartMs
                    ? formatPromoCountdown(liveDoubleBonusStatus.promoStartMs - promoNowMs)
                    : promoNowMs <= liveDoubleBonusStatus.promoEndMs
                    ? formatPromoCountdown(liveDoubleBonusStatus.promoEndMs - promoNowMs)
                    : 'Ended'}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Level 1 Double Bonus Card */}
            {(() => {
              const l1 = liveDoubleBonusStatus.l1;
              const l1Rem = l1.windowEndMs !== null ? Math.max(0, l1.windowEndMs - promoNowMs) : 0;
              const l1Pct = Math.min(100, Math.round((l1.activeInWindow / l1.targetCount) * 100));
              const isNew = l1.state === 'eligible' || l1.state === 'qualified';
              return (
                <div className="rounded-xl bg-[#061524] border border-[#00F0FF]/35 p-4 md:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-headline font-semibold uppercase tracking-[0.18em] text-[#6cefff]">
                        Level 1 &nbsp;·&nbsp; New Jan-1+ Joinings Only
                      </div>
                      <div className="flex items-baseline gap-2.5 mt-1.5">
                        <span className="text-sm font-headline font-medium text-slate-500 line-through tabular-nums">$20</span>
                        <span className="text-3xl font-luxury font-bold tracking-[0.03em] bg-gradient-to-b from-[#fff3c4] via-[#e2be53] to-[#c99b26] bg-clip-text text-transparent tabular-nums leading-none">$40</span>
                        <span className="text-[11px] font-headline font-semibold uppercase tracking-[0.18em] text-[#9fb3c8]">USDT</span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[12.5px] leading-relaxed text-slate-300/95 font-body font-normal">
                    {l1.state === 'not_eligible_existing'
                      ? 'Your wallet joined before 1 Jan 2027. Double Bonus is strictly for new Jan-1+ joinings; standard $20 L1 milestone applies.'
                      : 'Complete 10 active direct partners within 72 hours of your activation date to unlock $40 instead of $20.'}
                  </p>

                  {isNew && (
                    <div className="space-y-1.5 pt-0.5">
                      <div className="flex items-center justify-between text-[11px] font-headline font-medium tracking-[0.04em] tabular-nums">
                        <span className="text-slate-300">
                          {l1.activeInWindow} / {l1.targetCount} active directs in 72h
                        </span>
                        <span className="text-[#00F0FF] font-semibold">
                          {l1.state === 'qualified' ? 'Qualified' : formatPromoCountdown(l1Rem)}
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[#030b14] rounded-full overflow-hidden border border-[#1c2b3b]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#00F0FF] to-[#D4AF37] transition-all duration-500"
                          style={{ width: `${l1Pct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Level 2 Double Bonus Card */}
            {(() => {
              const l2 = liveDoubleBonusStatus.l2;
              const l2Rem = l2.windowEndMs !== null ? Math.max(0, l2.windowEndMs - promoNowMs) : 0;
              const l2Pct = Math.min(100, Math.round((l2.activeInWindow / l2.targetCount) * 100));
              const isNewL2 = l2.state === 'eligible' || l2.state === 'qualified';
              return (
                <div className="rounded-xl bg-[#061524] border border-[#D4AF37]/40 p-4 md:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-headline font-semibold uppercase tracking-[0.18em] text-[#f0cf6e]">
                        Level 2 &nbsp;·&nbsp; New Jan-1+ Joinings Only
                      </div>
                      <div className="flex items-baseline gap-2.5 mt-1.5">
                        <span className="text-sm font-headline font-medium text-slate-500 line-through tabular-nums">$200</span>
                        <span className="text-3xl font-luxury font-bold tracking-[0.03em] bg-gradient-to-b from-[#fff3c4] via-[#e2be53] to-[#c99b26] bg-clip-text text-transparent tabular-nums leading-none">$400</span>
                        <span className="text-[11px] font-headline font-semibold uppercase tracking-[0.18em] text-[#9fb3c8]">USDT</span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[12.5px] leading-relaxed text-slate-300/95 font-body font-normal">
                    {l2.state === 'not_eligible_existing'
                      ? 'Your wallet joined before 1 Jan 2027. Double Bonus is strictly for new Jan-1+ joinings; standard $200 L2 milestone applies.'
                      : 'Build 100 active team partners at Level 2 by 30 Jan 2027 IST to unlock $400 instead of $200.'}
                  </p>

                  {isNewL2 && (
                    <div className="space-y-1.5 pt-0.5">
                      <div className="flex items-center justify-between text-[11px] font-headline font-medium tracking-[0.04em] tabular-nums">
                        <span className="text-slate-300">
                          {l2.activeInWindow} / {l2.targetCount} active L2 partners
                        </span>
                        <span className="text-[#f0cf6e] font-semibold">
                          {l2.state === 'qualified' ? 'Qualified' : formatPromoCountdown(l2Rem)}
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[#030b14] rounded-full overflow-hidden border border-[#1c2b3b]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#D4AF37] to-[#00F0FF] transition-all duration-500"
                          style={{ width: `${l2Pct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Official Team-Based Reward Program Milestones */}
      <TeamRewardMilestonesSection
        directPartners={directPartners}
        downlinePartners={downlinePartners}
        levelCounts={effectiveStats?.levelCounts}
        activeDirectPartners={effectiveStats?.activeDirectPartners}
        activeDownlinePartners={effectiveStats?.activeDownlinePartners}
        activeLevelCounts={effectiveStats?.activeLevelCounts}
        onClaimReward={handleClaimMilestone}
        walletAddress={walletAddress}
        hasActiveMining={hasActiveMining}
        onOpenDepositModal={onOpenDepositModal}
        doubleBonusStatus={liveDoubleBonusStatus}
        serverClaimedMilestoneIds={effectiveStats?.claimedMilestoneIds}
      />

      {/* Recent Referral Activity Table */}
      <div className="bg-[#122130] rounded-xl p-5 md:p-6 border border-[#1c2b3b] shadow-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-lg font-bold font-headline text-white mb-1">Recent Network Partner Activity</h2>
            <p className="text-xs text-[#c6c6cc]">Live partners joining your network. Only partners with an <strong>Active Mining Ring</strong> count toward Team Milestones.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[11px] font-mono font-bold flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>{effectiveStats?.activeTotalPartners ?? referralsList.filter((r: any) => r.hasActiveMining).length} Active Miners</span>
            </span>
          </div>
        </div>

        {referralsList.length === 0 ? (
          <div className="py-10 px-4 rounded-xl bg-[#0a0f1d] border border-[#1c2b3b] text-center flex flex-col items-center justify-center space-y-2.5">
            <div className="w-12 h-12 rounded-xl bg-[#00F0FF]/10 text-[#00F0FF] flex items-center justify-center border border-[#00F0FF]/25 shadow-sm">
              <span className="material-symbols-outlined text-[26px]">group_add</span>
            </div>
            <div className="max-w-md">
              <h3 className="text-sm font-bold font-headline text-white">No Referred Partners Yet</h3>
              <p className="text-xs text-[#94a3b8] mt-0.5 leading-relaxed">
                Share your unique link above. As partners join and activate mining nodes, they will count toward your milestones here.
              </p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="text-[#c6c6cc] font-headline border-b border-[#1c2b3b]">
                  <th className="py-2.5 px-3">Invited Member</th>
                  <th className="py-2.5 px-3">Tier</th>
                  <th className="py-2.5 px-3">Mining Ring Status</th>
                  <th className="py-2.5 px-3">Milestone Qualification</th>
                  <th className="py-2.5 px-3 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c2b3b]/40">
                {referralsList.map((ref, i) => {
                  const rawDate = ref.createdAt || (ref as any).joinedAt || (ref as any).timestamp;
                  let dateStr = 'Recent';
                  let timeStr = '';
                  if (rawDate) {
                    const d = new Date(rawDate);
                    if (!isNaN(d.getTime())) {
                      dateStr = d.toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      });
                      timeStr = d.toLocaleTimeString('en-US', {
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      });
                    }
                  }
                  const refAddr = ref.refereeAddress || (ref as any).address || '0xUnknown';
                  const isMiningActive = Boolean((ref as any).hasActiveMining);

                  return (
                    <tr key={ref.id || i} className="hover:bg-[#1c2b3b]/30 transition-colors">
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 font-mono text-[#00F0FF] text-xs font-semibold">
                          <span>{refAddr.length >= 10 ? `${refAddr.slice(0, 6)}...${refAddr.slice(-4)}` : refAddr}</span>
                          {i === 0 && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold font-headline bg-[#00F0FF]/15 text-[#00F0FF] border border-[#00F0FF]/30 tracking-wider">
                              NEW
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2.5 py-0.5 rounded text-xs font-headline font-semibold border ${
                          (ref.tier || 1) === 1
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            : 'bg-[#00F0FF]/15 text-[#00F0FF] border-[#00F0FF]/30'
                        }`}>
                          {(ref.tier || 1) === 1 ? 'Direct (L1)' : `Downline (L${ref.tier})`}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        {isMiningActive ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-headline font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                            <span>Mining Ring Active</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-headline font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            <span className="material-symbols-outlined text-[13px]">hourglass_empty</span>
                            <span>No Active Ring</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold">
                        {isMiningActive ? (
                          <span className="text-emerald-400 flex items-center gap-1">
                            <span className="material-symbols-outlined text-[15px]">check_circle</span>
                            <span>Counts (+1 Active)</span>
                          </span>
                        ) : (
                          <span className="text-slate-400 flex items-center gap-1 text-[11px]">
                            <span className="material-symbols-outlined text-[15px] text-slate-500">pending</span>
                            <span>Pending Ring Activation</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="font-mono text-white text-xs font-semibold tracking-wide">{dateStr}</div>
                        {timeStr && <div className="text-[10px] text-[#94a3b8] font-mono mt-0.5">{timeStr}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ============================================================
          WITHDRAWAL REQUEST MODAL (TEAM MILESTONE REWARDS)
         ============================================================ */}
      {isWithdrawModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="relative w-full max-w-lg bg-[#0a1424] border-2 border-[#D4AF37]/50 rounded-2xl shadow-[0_0_50px_rgba(212,175,55,0.25)] p-5 sm:p-7 space-y-5 max-h-[90vh] overflow-y-auto">
            {/* Ambient Top Glow */}
            <div className="absolute top-0 left-1/4 right-1/4 h-1 bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent" />

            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#D4AF37]/20 to-[#00F0FF]/20 border border-[#D4AF37]/40 flex items-center justify-center text-[#D4AF37] shadow-inner">
                  <span className="material-symbols-outlined text-[24px]">account_balance_wallet</span>
                </div>
                <div>
                  <h3 className="text-lg sm:text-xl font-black font-headline text-white tracking-tight">
                    Withdraw Milestone Rewards
                  </h3>
                  <p className="text-xs text-[#94a3b8] font-body">
                    Team Career Milestones · BEP-20 Network
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsWithdrawModalOpen(false);
                  setWithdrawMessage(null);
                }}
                className="w-8 h-8 rounded-lg bg-[#142232] text-[#94a3b8] hover:text-white hover:bg-[#1e334c] flex items-center justify-center transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Balance Overview Card */}
            <div className="p-4 rounded-xl bg-gradient-to-r from-[#0d1d2c] via-[#091828] to-[#0d1d2c] border border-[#1c2b3b] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-body font-semibold text-slate-400 uppercase tracking-wider">
                  Available Rewards to Withdraw
                </span>
                <span className="px-2.5 py-0.5 rounded text-xs font-headline font-bold bg-[#D4AF37]/15 text-[#D4AF37] border border-[#D4AF37]/30">
                  READY
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl sm:text-3xl font-extrabold font-headline text-[#D4AF37] tabular-nums">
                  {availableToWithdraw.toFixed(2)}
                </span>
                <span className="text-sm font-bold text-white font-headline">USDT</span>
                <span className="text-xs text-slate-400 font-body ml-auto">
                  Total Claimed: ${totalEarnedUsdt.toFixed(2)}
                </span>
              </div>
              {pendingAmount > 0 && (
                <div className="text-xs font-body text-amber-300/90 bg-amber-500/10 px-2.5 py-1.5 rounded-lg border border-amber-500/20 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" />
                  <span>You have <strong>${pendingAmount.toFixed(2)} USDT</strong> currently pending Admin approval.</span>
                </div>
              )}
            </div>

            {/* Withdrawal Form */}
            <form onSubmit={handleExecuteWithdrawalRequest} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-body font-bold text-[#c6c6cc]">
                    Withdrawal Amount (USDT)
                  </label>
                  <button
                    type="button"
                    onClick={() => setWithdrawAmount(String(availableToWithdraw))}
                    className="text-xs font-headline font-bold text-[#00F0FF] hover:underline cursor-pointer"
                  >
                    MAX ({availableToWithdraw.toFixed(2)} USDT)
                  </button>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    step="any"
                    min="1"
                    max={availableToWithdraw}
                    placeholder="Enter amount (e.g. 15.00)"
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    className="w-full bg-[#05111e] border border-[#1c2b3b] focus:border-[#D4AF37] rounded-xl px-4 py-3 text-white font-mono text-sm outline-none transition-colors"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-headline font-bold text-xs text-[#94a3b8]">
                    USDT
                  </span>
                </div>
                {withdrawAmount && !isNaN(parseFloat(withdrawAmount)) && (
                  <div className="mt-2 flex items-center justify-between text-xs font-mono p-2 rounded-lg bg-[#071322] border border-[#1c2b3b]/80">
                    <span className="text-slate-400">Remaining After Withdrawal:</span>
                    <span className="font-bold text-[#00F0FF]">
                      ${Math.max(0, +(availableToWithdraw - parseFloat(withdrawAmount)).toFixed(2))} USDT
                    </span>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                  <label className="text-xs font-body font-bold text-[#c6c6cc] flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px] text-[#00F0FF]">account_balance_wallet</span>
                    <span>Destination BSC (BEP-20) Wallet Address</span>
                  </label>
                  <span className="text-xs font-body text-emerald-400 flex items-center gap-1 font-semibold">
                    <span className="material-symbols-outlined text-[14px]">lock</span>
                    Locked &amp; Non-Editable
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="text"
                    readOnly
                    tabIndex={-1}
                    value={walletAddress || withdrawAddress || ''}
                    placeholder="No wallet connected..."
                    className="w-full bg-[#030914] border border-[#1a2c3d] rounded-xl px-4 py-3 text-[#00F0FF] font-mono text-xs sm:text-sm outline-none cursor-not-allowed select-all pr-28 transition-colors shadow-inner opacity-90"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-headline font-bold pointer-events-none select-none">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>Connected</span>
                  </div>
                </div>
                <p className="mt-1.5 text-xs font-body text-slate-400 flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px] text-[#00F0FF]">shield</span>
                  <span>Locked directly to your active Web3 wallet extension to prevent tampering.</span>
                </p>
              </div>

              {/* Protocol Specs Badge */}
              <div className="p-3.5 rounded-xl bg-[#071322] border border-[#1c2b3b] text-xs font-body space-y-1.5 text-slate-300">
                <div className="flex justify-between">
                  <span className="text-slate-400">Network:</span>
                  <span className="text-white font-semibold">Binance Smart Chain (BEP-20)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Protocol Fee:</span>
                  <span className="text-emerald-400 font-bold">0.00 USDT (0%)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Approval Method:</span>
                  <span className="text-[#00F0FF] font-semibold">Review By Nodescan</span>
                </div>
              </div>

              {withdrawMessage && (
                <div
                  className={`p-3.5 rounded-xl text-xs font-body flex items-start gap-2 border ${
                    withdrawMessage.type === 'success'
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : 'bg-red-500/10 text-red-300 border-red-500/30'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
                    {withdrawMessage.type === 'success' ? 'check_circle' : 'error'}
                  </span>
                  <span>{withdrawMessage.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmittingWithdraw || availableToWithdraw <= 0}
                className="w-full py-3.5 rounded-xl bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] hover:from-[#ffe088] hover:to-[#7df4ff] text-[#0A0F1D] font-headline font-black text-xs sm:text-sm uppercase tracking-wider shadow-[0_0_20px_rgba(212,175,55,0.4)] transition-all flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {isSubmittingWithdraw ? (
                  <>
                    <span className="w-4 h-4 border-2 border-[#0A0F1D] border-t-transparent rounded-full animate-spin" />
                    <span>Submitting Request...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[18px]">send</span>
                    <span>Submit Withdrawal Request</span>
                  </>
                )}
              </button>
            </form>

            {/* Withdrawal Requests History */}
            <div className="pt-3 border-t border-[#1c2b3b] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-headline font-bold text-white uppercase tracking-wider">
                  Your Withdrawal Requests
                </span>
                <span className="text-xs font-body text-slate-400">
                  {activeWithdrawals.length} Total
                </span>
              </div>

              {activeWithdrawals.length === 0 ? (
                <div className="py-4 text-center text-xs font-body text-slate-400 bg-[#071322] rounded-xl border border-[#1c2b3b]">
                  No withdrawal requests made yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1 scrollbar-thin">
                  {activeWithdrawals.map((w, idx) => (
                    <div
                      key={`${w.id || 'wdr'}-${idx}`}
                      className="p-3 rounded-xl bg-[#071322] border border-[#1c2b3b] flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-headline font-bold text-white text-xs sm:text-sm">
                            {w.amount.toFixed(2)} USDT
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-xs font-headline font-bold uppercase ${
                              w.status === 'approved'
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                                : w.status === 'pending'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse'
                                : 'bg-red-500/20 text-red-400 border border-red-500/40'
                            }`}
                          >
                            {w.status === 'approved' ? '✓ DONE / APPROVED' : w.status === 'pending' ? '⏳ PENDING REVIEW' : '✕ REJECTED'}
                          </span>
                        </div>
                        <div className="text-xs font-mono text-slate-400 mt-1 truncate">
                          To: {w.destinationAddress ? `${w.destinationAddress.slice(0, 8)}...${w.destinationAddress.slice(-6)}` : 'Wallet'}
                        </div>
                        {w.txHash && (
                          <div className="text-xs font-mono text-emerald-400 truncate max-w-xs mt-0.5">
                            Tx: {w.txHash.slice(0, 16)}...
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0 text-[11px] font-mono text-slate-400">
                        <div>
                          {(() => {
                            const raw = (w as any).createdAt || w.requestedAt;
                            if (!raw) return 'Recent';
                            const d = new Date(raw);
                            return !isNaN(d.getTime())
                              ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                              : 'Recent';
                          })()}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {(() => {
                            const raw = (w as any).createdAt || w.requestedAt;
                            if (!raw) return '';
                            const d = new Date(raw);
                            return !isNaN(d.getTime())
                              ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
                              : '';
                          })()}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
