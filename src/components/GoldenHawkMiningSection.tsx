import React, { useState, useEffect } from 'react';
import { ethers } from 'ethers';
import { doc, setDoc } from 'firebase/firestore';
import { db as firestoreDb } from '../firebase';
import { SPIKE_LOGO_URL } from '../data/mockData';
import { HashrateLevelInfo } from '../types';
import { persistMiningStart, fetchActiveMiningSession } from '../services/miningSessionSync';
import { SPIKE_CONTRACT_ADDRESS, USDT_CONTRACT_ADDRESS, fetchOnChainBalances } from '../services/onchainBalance';
import {
  ChristmasCardBackdrop,
  CHRISTMAS_SNOW_CARD_CLASS,
  CHRISTMAS_SNOW_SUBCARD_CLASS,
} from './ChristmasDashboardBackground';

interface GoldenHawkMiningSectionProps {
  totalHashrate: number;
  walletBalance: number;
  walletAddress?: string;
  hashrateInfo?: HashrateLevelInfo | null;
  isWalletConnected?: boolean;
  onClaimReward?: (amount: number) => void;
  onDeployMoreNodes?: () => void;
  onAutoBuySuccess?: (tx: any, wallet: any, token: any) => void;
  activeNodesCount?: number;
  isNodeActive?: boolean;
  onOpenDepositModal?: () => void;
  isRootWallet?: boolean;
  christmasThemeEnabled?: boolean;
}

export const GoldenHawkMiningSection: React.FC<GoldenHawkMiningSectionProps> = ({
  totalHashrate,
  walletBalance,
  walletAddress,
  hashrateInfo,
  isWalletConnected = true,
  onClaimReward,
  onDeployMoreNodes,
  onAutoBuySuccess,
  activeNodesCount,
  isNodeActive,
  onOpenDepositModal,
  isRootWallet = false,
  christmasThemeEnabled = false,
}) => {
  // Root / Master wallet status strictly verified via cryptographic signature session
  const isRootWalletUser = Boolean(isRootWallet);
  const mutedText = christmasThemeEnabled ? 'text-white' : 'text-slate-400';
  const mutedSlate = christmasThemeEnabled ? 'text-white' : 'text-[#94a3b8]';

  // Turbo 10x is permanently fixed as requested
  const isTurbo = true;

  // Check if user has deposited 10 USDT or has active mining rigs
  const [hasDeposited5Usdt, setHasDeposited5Usdt] = useState<boolean>(() => {
    try {
      if (walletAddress) {
        return localStorage.getItem(`spike_mining_active_${walletAddress.toLowerCase()}`) === 'true';
      }
      return false;
    } catch {
      return false;
    }
  });

  // 24-Hour Mining Cycle Countdown (86,400 seconds) — preserve completed cycles too so full 24h reward stays claimable
  const [cycleStartTime, setCycleStartTime] = useState<number>(() => {
    try {
      if (walletAddress) {
        const stored = localStorage.getItem(`spike_cycle_start_${walletAddress.toLowerCase()}`);
        if (stored && !isNaN(Number(stored)) && Number(stored) > 0) {
          return Number(stored);
        }
      }
      return 0;
    } catch {
      return 0;
    }
  });

  const is24hRunning = cycleStartTime > 0 && Math.floor((Date.now() - cycleStartTime) / 1000) < 86400;

  // Animation & loop runs when 10 USDT is deposited or mining node is active
  const isMining = Boolean(
    isNodeActive ||
    hasDeposited5Usdt ||
    is24hRunning ||
    (activeNodesCount !== undefined && activeNodesCount > 0) ||
    totalHashrate > 0
  );

  const [isStriking, setIsStriking] = useState<boolean>(false);
  const [accumulatedSpike, setAccumulatedSpike] = useState<number>(() => {
    try {
      if (walletAddress) {
        const val = localStorage.getItem(`spike_accumulated_spk_${walletAddress.toLowerCase()}`);
        if (val && !isNaN(Number(val))) return Number(val);
      }
      return 0;
    } catch {
      return 0;
    }
  });
  const [accumulatedUsdt, setAccumulatedUsdt] = useState<number>(() => {
    try {
      if (walletAddress) {
        const val = localStorage.getItem(`spike_accumulated_usdt_${walletAddress.toLowerCase()}`);
        if (val && !isNaN(Number(val))) return Number(val);
      }
      return 0;
    } catch {
      return 0;
    }
  });
  const [currentBlock, setCurrentBlock] = useState<number>(38192842);
  const [sharesCount, setSharesCount] = useState<number>(() => {
    try {
      if (walletAddress) {
        const val = localStorage.getItem(`spike_mining_shares_${walletAddress.toLowerCase()}`);
        if (val && !isNaN(Number(val))) return Number(val);
      }
      return 0;
    } catch {
      return 0;
    }
  });
  const [lastBlockTime, setLastBlockTime] = useState<string>('Standby');
  const [claimedNotice, setClaimedNotice] = useState<boolean>(false);
  const [strikeNotice, setStrikeNotice] = useState<string | null>(null);
  const [isAutoBuying, setIsAutoBuying] = useState<boolean>(false);
  const [lastAutoBuyTx, setLastAutoBuyTx] = useState<any | null>(null);
  const [autoBuyNotice, setAutoBuyNotice] = useState<string | null>(null);
  const [claimErrorNotice, setClaimErrorNotice] = useState<string | null>(null);
  const [showClaimSuccessModal, setShowClaimSuccessModal] = useState<boolean>(false);
  const [showApprovalModal, setShowApprovalModal] = useState<boolean>(false);
  const [copiedRouterModal, setCopiedRouterModal] = useState<boolean>(false);

  const [secondsRemaining, setSecondsRemaining] = useState<number>(() => {
    if (cycleStartTime > 0) {
      const elapsed = Math.floor((Date.now() - cycleStartTime) / 1000);
      return Math.max(0, 86400 - elapsed);
    }
    return 86400;
  });

  // Listen for mining started or server-synced cycle event
  useEffect(() => {
    const handleMiningStarted = (e: any) => {
      const eventAddr = typeof e?.detail?.address === 'string' ? e.detail.address.toLowerCase().trim() : '';
      if (eventAddr && walletAddress && eventAddr !== walletAddress.toLowerCase().trim()) {
        return;
      }
      setHasDeposited5Usdt(true);
      const startTs = (e?.detail?.startTime && typeof e.detail.startTime === 'number' && e.detail.startTime > 0)
        ? e.detail.startTime
        : Date.now();
      const elapsed = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
      const remaining = Math.max(0, 86400 - elapsed);
      setCycleStartTime(startTs);
      setSecondsRemaining(remaining);
      if (elapsed < 60) {
        setAccumulatedSpike(0);
        setAccumulatedUsdt(0);
      }
      try {
        if (walletAddress) {
          localStorage.setItem(`spike_mining_active_${walletAddress.toLowerCase()}`, 'true');
          localStorage.setItem(`spike_cycle_start_${walletAddress.toLowerCase()}`, String(startTs));
          if (elapsed < 60) {
            localStorage.setItem(`spike_accumulated_spk_${walletAddress.toLowerCase()}`, '0');
          }
        }
      } catch {}
    };
    window.addEventListener('spike_mining_started', handleMiningStarted);
    return () => window.removeEventListener('spike_mining_started', handleMiningStarted);
  }, [walletAddress]);

  // Synchronize cycle start time and mining status whenever walletAddress changes or hydrates
  useEffect(() => {
    if (!walletAddress) {
      setHasDeposited5Usdt(false);
      setCycleStartTime(0);
      setSecondsRemaining(86400);
      setAccumulatedSpike(0);
      setAccumulatedUsdt(0);
      setSharesCount(0);
      return;
    }
    const norm = walletAddress.toLowerCase();
    const stored = localStorage.getItem(`spike_cycle_start_${norm}`);
    const isAct = localStorage.getItem(`spike_mining_active_${norm}`) === 'true';
    if (stored && !isNaN(Number(stored)) && Number(stored) > 0) {
      const parsedStart = Number(stored);
      const elapsed = Math.max(0, Math.floor((Date.now() - parsedStart) / 1000));
      setCycleStartTime(parsedStart);
      setSecondsRemaining(Math.max(0, 86400 - elapsed));
      setHasDeposited5Usdt(true);
    } else if (isAct) {
      setHasDeposited5Usdt(true);
    }

    // Authoritative check from database & Firestore so disconnects/reconnects and completed 24h cycles stay intact
    fetchActiveMiningSession(walletAddress).then((session) => {
      if (session && session.active) {
        setHasDeposited5Usdt(true);
        if (session.startTime > 0) {
          setCycleStartTime(session.startTime);
          setSecondsRemaining(session.secondsRemaining);
          try {
            localStorage.setItem(`spike_cycle_start_${norm}`, String(session.startTime));
            localStorage.setItem(`spike_mining_active_${norm}`, 'true');
          } catch {}
        } else {
          try {
            localStorage.setItem(`spike_mining_active_${norm}`, 'true');
          } catch {}
        }
      }
    }).catch(() => {});

    const cachedSpk = localStorage.getItem(`spike_accumulated_spk_${norm}`);
    if (cachedSpk && !isNaN(Number(cachedSpk))) {
      setAccumulatedSpike(Number(cachedSpk));
    }
    const cachedUsdt = localStorage.getItem(`spike_accumulated_usdt_${norm}`);
    if (cachedUsdt && !isNaN(Number(cachedUsdt))) {
      setAccumulatedUsdt(Number(cachedUsdt));
    }
  }, [walletAddress]);

  // Real-time 24-hour countdown ticker
  useEffect(() => {
    if (!isMining || cycleStartTime <= 0) return;
    const syncRemaining = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - cycleStartTime) / 1000));
      const remaining = Math.max(0, 86400 - elapsed);
      setSecondsRemaining(remaining);
    };
    syncRemaining();
    const timer = setInterval(syncRemaining, 1000);
    return () => clearInterval(timer);
  }, [isMining, cycleStartTime]);

  // Helper to format countdown: HH:MM:SS
  const formatCountdown = (totalSecs: number) => {
    const h = Math.floor(totalSecs / 3600);
    const m = Math.floor((totalSecs % 3600) / 60);
    const s = totalSecs % 60;
    return `${h.toString().padStart(2, '0')}h ${m.toString().padStart(2, '0')}m ${s.toString().padStart(2, '0')}s`;
  };

  // Sync accumulated rewards to localStorage
  useEffect(() => {
    if (isMining && accumulatedSpike > 0 && walletAddress) {
      try {
        localStorage.setItem(`spike_accumulated_spk_${walletAddress.toLowerCase()}`, String(accumulatedSpike));
        localStorage.setItem(`spike_accumulated_usdt_${walletAddress.toLowerCase()}`, String(accumulatedUsdt));
        localStorage.setItem(`spike_mining_shares_${walletAddress.toLowerCase()}`, String(sharesCount));
      } catch {}
    }
  }, [accumulatedSpike, accumulatedUsdt, sharesCount, walletAddress, isMining]);

  // User active hashrate derived from backend referral tiers or admin overrides
  // Formula: Target Days = 6000 / activeHashrate
  // Fresh user: 100 VH/s -> 60 days -> daily yield = 1 / 60 ≈ 0.01667 SPK/24h
  // Level 1: 200 VH/s -> 30 days -> daily yield = 1 / 30 ≈ 0.03333 SPK/24h
  // Level 2: 400 VH/s -> 15 days -> daily yield = 1 / 15 ≈ 0.06667 SPK/24h
  // Level 3: 600 VH/s -> 10 days -> daily yield = 1 / 10 = 0.10000 SPK/24h
  // Level 4: 857.14 VH/s -> 7 days -> daily yield = 1 / 7 ≈ 0.14286 SPK/24h
  const activeHashrate = hashrateInfo?.hashrate ?? 100;
  const activeUnit = hashrateInfo?.unit ?? 'VH/s';
  const activeLevel = hashrateInfo?.level ?? 'Fresh user';
  const targetDays = hashrateInfo?.targetDays ?? (activeHashrate > 0 ? +(6000 / activeHashrate).toFixed(1) : 60);
  const dailySpkYield = hashrateInfo?.dailySpkYield ?? +(1 / targetDays).toFixed(5);

  // 24-Hour Mining Cycle Complete check (Cycle duration: 86,400 seconds = 24 hours)
  const elapsedCycleSeconds = (isMining && cycleStartTime > 0)
    ? Math.max(0, Math.floor((Date.now() - cycleStartTime) / 1000))
    : 0;
  const is24hComplete = (cycleStartTime > 0 && elapsedCycleSeconds >= 86400);
  const isActivelyMining = isMining && !is24hComplete && (cycleStartTime === 0 || secondsRemaining > 0);

  // Effective Cluster Hashrate with fixed 10x Turbo speed (halts to 0 when 24h cycle finishes)
  const effectiveHashrate = isActivelyMining ? Math.max(totalHashrate * 10, 12.5) : 0;

  // Mined token yield strictly tied to the user's active velocity tier
  const currentMinedSpk = isMining
    ? (is24hComplete
        ? dailySpkYield
        : Math.min(dailySpkYield, Number(((Math.min(86400, elapsedCycleSeconds) / 86400) * dailySpkYield).toFixed(6))))
    : 0;

  const currentMinedUsdt = Number((currentMinedSpk * 1.12).toFixed(4));
  const cycleProgressPct = Math.min(100, Math.max(0, ((86400 - secondsRemaining) / 86400) * 100));

  // Real-time mining ticker: syncs telemetry and block hashes every second; stops cleanly when 24h expires
  useEffect(() => {
    if (!isActivelyMining || secondsRemaining === 0) {
      setLastBlockTime(is24hComplete ? '24h Cycle Complete · Mining Stopped' : 'Standby');
      return;
    }

    setSharesCount((prev) => (prev === 0 ? 124 : prev));
    setLastBlockTime('Just now');

    const interval = setInterval(() => {
      // Sync accumulated state for localStorage and components
      setAccumulatedSpike(currentMinedSpk);
      setAccumulatedUsdt(currentMinedUsdt);

      if (Math.random() > 0.45) {
        setCurrentBlock((b) => b + 1);
        setSharesCount((s) => s + 1);
        setLastBlockTime('Just now');

        if (Math.random() > 0.65) {
          setIsStriking(true);
          setTimeout(() => setIsStriking(false), 1400);
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isActivelyMining, secondsRemaining, is24hComplete, currentMinedSpk, currentMinedUsdt]);

  // Trigger high-velocity power strike into the coin
  const handleStrikeBlock = () => {
    if (isStriking) return;
    if (is24hComplete) {
      setStrikeNotice('⚠️ 24H CYCLE FINISHED · Mining is stopped. Please claim rewards to restart next cycle!');
      setTimeout(() => setStrikeNotice(null), 3500);
      return;
    }
    setIsStriking(true);
    setStrikeNotice('⚡ CORE PULSE: BLOCK #38,192,845 FORGED!');
    setCurrentBlock((b) => b + 1);
    setSharesCount((s) => s + 12);

    setTimeout(() => {
      setIsStriking(false);
    }, 1400);

    setTimeout(() => {
      setStrikeNotice(null);
    }, 3500);
  };

  const [claimProgressStep, setClaimProgressStep] = useState<number>(0);

  const handleClaim = async () => {
    // Exact mined SPIKE amount to auto-buy via PancakeSwap V3 Router strictly adhering to user's hashrate
    const spkToBuy = is24hComplete
      ? dailySpkYield
      : (currentMinedSpk > 0 ? currentMinedSpk : dailySpkYield);

    if (spkToBuy <= 0 || isAutoBuying) return;

    setClaimErrorNotice(null);

    if (!walletAddress || !ethers.isAddress(walletAddress)) {
      setClaimErrorNotice('Please connect a valid BNB Smart Chain (BEP-20) wallet first.');
      return;
    }

    setIsAutoBuying(true);
    setClaimProgressStep(1);
    setAutoBuyNotice('Connecting to Web3 BSC Network & Validating Proof-of-Work shares...');

    const poolAddr = '0xdB75fAB72e56492CFE870344D115C57047992F3c'; // Official PancakeSwap V3 Liquidity Pool (Pair, 0.05%)
    const routerAddr = ethers.getAddress('0x13f4EA83D0bd40E75C8222255bc855a974568Dd4'); // Official PancakeSwap V3 Smart Router
    const userAddr = ethers.getAddress(walletAddress);
    const usdtContract = ethers.getAddress(USDT_CONTRACT_ADDRESS); // BEP-20 USDT
    const spkContract = ethers.getAddress(SPIKE_CONTRACT_ADDRESS); // Verified BEP-20 SPIKE (SPK)
    const usdtCost = Math.max(0.0001, +(spkToBuy * 1.12).toFixed(4));

    let web3TxHash: string | undefined = undefined;
    let onChainSpkFromLogs = 0;
    let confirmedBlockNumber: number | undefined = undefined;
    const win = typeof window !== 'undefined' ? (window as any) : null;

    const BSC_PUBLIC_RPCS = [
      'https://bsc-dataseed.binance.org/',
      'https://bsc-dataseed1.defibit.io/',
      'https://bsc-dataseed1.binance.org/',
      'https://binance.llamarpc.com',
    ];

    const callBscJsonRpc = async (method: string, params: unknown[]): Promise<any> => {
      if (win?.ethereum) {
        try {
          const chainHex = await win.ethereum.request({ method: 'eth_chainId' });
          if (chainHex === '0x38' || chainHex === '56' || chainHex === 56) {
            const res = await win.ethereum.request({ method, params });
            if (res !== undefined && res !== null) return res;
          }
        } catch {}
      }
      for (const rpcUrl of BSC_PUBLIC_RPCS) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const res = await fetch(rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (res.ok) {
            const json = await res.json();
            if (json && json.result !== undefined && json.result !== null) {
              return json.result;
            }
          }
        } catch {}
      }
      return null;
    };

    const buildClientSideV3ClaimTx = async (sender: string) => {
      try {
        const checksumSender = ethers.getAddress(sender);
        const erc20Iface = new ethers.Interface([
          'function balanceOf(address owner) view returns (uint256)',
          'function allowance(address owner, address spender) view returns (uint256)',
          'function approve(address spender, uint256 amount) returns (bool)',
        ]);
        const v3RouterIface = new ethers.Interface([
          'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)',
        ]);

        const amountInWei = ethers.parseUnits(usdtCost.toFixed(6), 18);
        const [balHex, allowHex] = await Promise.all([
          callBscJsonRpc('eth_call', [{ to: usdtContract, data: erc20Iface.encodeFunctionData('balanceOf', [checksumSender]) }, 'latest']),
          callBscJsonRpc('eth_call', [{ to: usdtContract, data: erc20Iface.encodeFunctionData('allowance', [checksumSender, routerAddr]) }, 'latest']),
        ]);

        if (balHex === null || allowHex === null) {
          return null;
        }

        const balRaw = balHex && balHex !== '0x' ? BigInt(balHex) : 0n;
        const allowRaw = allowHex && allowHex !== '0x' ? BigInt(allowHex) : 0n;
        const userUsdtBalance = Number(ethers.formatUnits(balRaw, 18));
        const hasEnoughUsdt = balRaw >= amountInWei;
        const needsApproval = allowRaw < amountInWei;

        const approveData = erc20Iface.encodeFunctionData('approve', [routerAddr, ethers.MaxUint256]);
        const swapData = v3RouterIface.encodeFunctionData('exactInputSingle', [{
          tokenIn: usdtContract,
          tokenOut: spkContract,
          fee: 500,
          recipient: checksumSender,
          amountIn: amountInWei,
          amountOutMinimum: 0n,
          sqrtPriceLimitX96: 0n,
        }]);

        return {
          hasEnoughUsdt,
          userUsdtBalance,
          needsApproval,
          approveTx: { to: usdtContract, data: approveData, value: '0x0', gas: '0x15F90' },
          swapTx: { to: routerAddr, data: swapData, value: '0x0', gas: '0x3D090' },
        };
      } catch (err) {
        console.warn('[Web3] Client-side V3 tx build error:', err);
        return null;
      }
    };

    const waitForReceipt = async (provider: any, hash: string, maxAttempts = 28) => {
      for (let i = 0; i < maxAttempts; i++) {
        try {
          const rec = await provider.request({ method: 'eth_getTransactionReceipt', params: [hash] });
          if (rec && rec.blockNumber) return rec;
        } catch {}
        try {
          const rpcRec = await callBscJsonRpc('eth_getTransactionReceipt', [hash]);
          if (rpcRec && rpcRec.blockNumber) return rpcRec;
        } catch {}
        await new Promise((r) => setTimeout(r, 1500));
      }
      return null;
    };

    const extractReceivedSpkFromReceipt = (receipt: any, recipientAddr: string): number => {
      try {
        const logs = Array.isArray(receipt?.logs) ? receipt.logs : [];
        const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
        const targetSpk = spkContract.toLowerCase();
        const targetRecipientTopic = '0x' + recipientAddr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
        let totalWei = 0n;
        for (const log of logs) {
          if (
            String(log?.address || '').toLowerCase() === targetSpk &&
            Array.isArray(log?.topics) &&
            String(log.topics[0] || '').toLowerCase() === transferTopic &&
            String(log.topics[2] || '').toLowerCase() === targetRecipientTopic &&
            typeof log.data === 'string' &&
            log.data.startsWith('0x')
          ) {
            totalWei += BigInt(log.data);
          }
        }
        return totalWei > 0n ? +Number(ethers.formatUnits(totalWei, 18)).toFixed(6) : 0;
      } catch {
        return 0;
      }
    };

    // Fetch live PancakeSwap V3 calldata, USDT allowance & relayer availability from backend (when available)
    let v3ClaimInfo: any = null;
    try {
      const prepRes = await fetch('/api/bsc/v3-claim-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userAddress: userAddr,
          spkAmount: spkToBuy,
          usdtAmount: usdtCost,
        }),
      });
      if (prepRes.ok && prepRes.headers.get('content-type')?.includes('application/json')) {
        v3ClaimInfo = await prepRes.json();
      }
    } catch {}

    // If backend relayer is NOT configured, enforce real Web3 wallet execution (Approve + exactInputSingle)
    if (!v3ClaimInfo?.relayerConfigured) {
      if (!win?.ethereum) {
        setIsAutoBuying(false);
        setClaimProgressStep(0);
        setAutoBuyNotice(null);
        setClaimErrorNotice('No Web3 wallet detected. Please open spikenodes.com inside your MetaMask, Trust Wallet, or SafePal DApp browser on BNB Smart Chain.');
        return;
      }

      try {
        setClaimProgressStep(1);
        setAutoBuyNotice('Preparing Nodescan V3 Smart Router execution in your Web3 wallet...');

        let accounts = await win.ethereum.request({ method: 'eth_accounts' });
        if (!accounts || accounts.length === 0) {
          accounts = await win.ethereum.request({ method: 'eth_requestAccounts' });
        }
        const activeSender = accounts?.[0] && ethers.isAddress(accounts[0]) ? ethers.getAddress(accounts[0]) : userAddr;

        // Ensure connected to BSC Mainnet (Chain ID: 0x38 / 56)
        let currentChain = await win.ethereum.request({ method: 'eth_chainId' });
        if (currentChain !== '0x38' && currentChain !== '56' && currentChain !== 56) {
          try {
            await win.ethereum.request({
              method: 'wallet_switchEthereumChain',
              params: [{ chainId: '0x38' }],
            });
          } catch (switchErr: any) {
            if (switchErr?.code === 4902) {
              await win.ethereum.request({
                method: 'wallet_addEthereumChain',
                params: [{
                  chainId: '0x38',
                  chainName: 'BNB Smart Chain Mainnet',
                  nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
                  rpcUrls: ['https://bsc-dataseed.binance.org/'],
                  blockExplorerUrls: ['https://bscscan.com/'],
                }],
              });
            } else {
              throw switchErr;
            }
          }
          currentChain = await win.ethereum.request({ method: 'eth_chainId' });
          if (currentChain !== '0x38' && currentChain !== '56' && currentChain !== 56) {
            throw new Error('Please switch your wallet network to BNB Smart Chain (BSC Mainnet) to claim real SPK.');
          }
        }

        // Re-fetch exact V3 calldata for activeSender if account changed or backend is unavailable (Hostinger static build)
        if (!v3ClaimInfo?.swapTx || activeSender.toLowerCase() !== userAddr.toLowerCase()) {
          v3ClaimInfo = null;
          try {
            const prepRes2 = await fetch('/api/bsc/v3-claim-tx', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userAddress: activeSender,
                spkAmount: spkToBuy,
                usdtAmount: usdtCost,
              }),
            });
            if (prepRes2.ok && prepRes2.headers.get('content-type')?.includes('application/json')) {
              v3ClaimInfo = await prepRes2.json();
            }
          } catch {}
        }

        if (!v3ClaimInfo?.swapTx) {
          v3ClaimInfo = await buildClientSideV3ClaimTx(activeSender);
        }

        if (!v3ClaimInfo?.swapTx) {
          throw new Error('Could not reach BNB Smart Chain RPC to read your USDT balance & router allowance. Please check your connection and try again.');
        }

        if (!v3ClaimInfo.hasEnoughUsdt) {
          const availUsdt = Number(v3ClaimInfo.userUsdtBalance || 0);
          throw new Error(`Insufficient BEP-20 USDT on BSC Mainnet for auto-swap claim. Wallet has ${availUsdt.toFixed(4)} USDT, required ~${usdtCost.toFixed(4)} USDT.`);
        }

        // Step 1: Approve USDT for PancakeSwap V3 Smart Router (only if allowance is insufficient)
        if (v3ClaimInfo.needsApproval && v3ClaimInfo.approveTx) {
          setAutoBuyNotice('Step 1/2: Please confirm BEP-20 USDT Approval in your Web3 wallet...');
          const approveHash = await win.ethereum.request({
            method: 'eth_sendTransaction',
            params: [{
              from: activeSender,
              to: v3ClaimInfo.approveTx.to || usdtContract,
              data: v3ClaimInfo.approveTx.data,
              value: '0x0',
              gas: v3ClaimInfo.approveTx.gas || '0x15F90',
            }],
          });
          if (!approveHash || typeof approveHash !== 'string' || !approveHash.startsWith('0x')) {
            throw new Error('USDT Approval transaction was not submitted.');
          }
          setAutoBuyNotice(`Step 1/2 Submitted (${approveHash.slice(0, 10)}...). Waiting for BSC block confirmation...`);
          const approveReceipt = await waitForReceipt(win.ethereum, approveHash, 28);
          if (!approveReceipt) {
            throw new Error(`USDT Approval (${approveHash.slice(0, 10)}...) is still pending on BSC. Please wait a few seconds and click Claim again.`);
          }
          if (approveReceipt.status === '0x0' || approveReceipt.status === '0x00' || Number(approveReceipt.status) === 0) {
            throw new Error('BEP-20 USDT Approval transaction reverted on BSC Mainnet. Please verify BNB gas balance.');
          }
        }

        // Step 2: Execute actual PancakeSwap V3 exactInputSingle Swap (USDT -> SPK directly to user's wallet!)
        setAutoBuyNotice('Step 2/2: Confirm Nodescan V3 Swap (USDT → SPK) in your Web3 wallet...');
        const swapHash = await win.ethereum.request({
          method: 'eth_sendTransaction',
          params: [{
            from: activeSender,
            to: v3ClaimInfo.swapTx.to || routerAddr,
            data: v3ClaimInfo.swapTx.data,
            value: '0x0',
            gas: v3ClaimInfo.swapTx.gas || '0x3D090',
          }],
        });

        if (!swapHash || typeof swapHash !== 'string' || !swapHash.startsWith('0x')) {
          throw new Error('Swap smart contract transaction was not submitted.');
        }

        web3TxHash = swapHash;
        setAutoBuyNotice(`V3 Swap Broadcasted (${web3TxHash.slice(0, 10)}...)! Waiting for BSC confirmation...`);
        const swapReceipt = await waitForReceipt(win.ethereum, web3TxHash, 28);
        if (!swapReceipt) {
          throw new Error(`Transaction broadcasted (${web3TxHash.slice(0, 10)}...), waiting for BSC confirmation. Check BscScan before retrying.`);
        }
        if (swapReceipt.status === '0x0' || swapReceipt.status === '0x00' || Number(swapReceipt.status) === 0) {
          throw new Error('Nodescan V3 Swap transaction reverted on BSC Mainnet. Please verify BNB gas & USDT balance.');
        }

        confirmedBlockNumber = swapReceipt.blockNumber ? parseInt(String(swapReceipt.blockNumber), 16) : undefined;
        onChainSpkFromLogs = extractReceivedSpkFromReceipt(swapReceipt, activeSender);
      } catch (web3Err: any) {
        console.warn('[Web3] Claim smart contract interaction stopped:', web3Err);
        setIsAutoBuying(false);
        setClaimProgressStep(0);
        setAutoBuyNotice(null);
        if (web3Err?.code === 4001 || web3Err?.message?.includes('User rejected') || web3Err?.message?.includes('User denied')) {
          setClaimErrorNotice('Wallet signature cancelled. Please confirm the smart contract transaction in your wallet to receive real SPK.');
        } else {
          setClaimErrorNotice(web3Err?.shortMessage || web3Err?.message || 'Web3 smart contract transaction failed. Real SPK was not credited.');
        }
        return;
      }
    } else if (v3ClaimInfo?.relayerConfigured) {
      setClaimProgressStep(1);
      setAutoBuyNotice('Backend Treasury Relayer active — dispatching real BEP-20 SPK directly to your BSC wallet...');
    }

    try {
      await new Promise((r) => setTimeout(r, 300));
      setClaimProgressStep(2);
      setAutoBuyNotice('Finalizing verified BSC claim & updating Node records...');

      let data: any = null;
      try {
        const res = await fetch('/api/testnet/harvest-autobuy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            address: userAddr,
            minedSpkAmount: onChainSpkFromLogs > 0 ? onChainSpkFromLogs : spkToBuy,
            hashrate: activeHashrate,
            slippageTolerance: 0.2,
            txHash: web3TxHash,
          }),
        });
        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          data = await res.json();
        }
      } catch {}

      const hasVerifiedOnChainTx = Boolean(web3TxHash) || Boolean(data?.spkCreditedOnChain && data?.tx?.txHash);
      if (!hasVerifiedOnChainTx) {
        setClaimErrorNotice(data?.relayerNotice || 'On-chain BSC transaction was not executed. Real SPK was not credited.');
        setAutoBuyNotice(null);
        return;
      }

      setClaimProgressStep(3);
      const effectiveCreditedSpk =
        onChainSpkFromLogs > 0
          ? onChainSpkFromLogs
          : (data?.onChainSpkReceived > 0 ? data.onChainSpkReceived : spkToBuy);
      const verifiedTxHash = web3TxHash || data.tx.txHash;

      setAutoBuyNotice(`✅ Verified On-Chain: +${effectiveCreditedSpk.toFixed(5)} SPK credited directly to your BSC wallet!`);

      const finalTx = (data && data.success && data.tx) ? {
        ...data.tx,
        txHash: verifiedTxHash,
        spkAmount: effectiveCreditedSpk,
        usdtAmount: usdtCost,
        blockNumber: confirmedBlockNumber || data.tx.blockNumber,
      } : {
        id: `claim-tx-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        userAddress: userAddr,
        txHash: verifiedTxHash,
        type: 'harvest_autobuy',
        spkAmount: effectiveCreditedSpk,
        usdtAmount: usdtCost,
        priceUsdt: +(usdtCost / effectiveCreditedSpk).toFixed(4),
        status: 'Confirmed',
        blockNumber: confirmedBlockNumber || 0,
        gasFeeBnb: 0.00012,
        details: `PancakeV3SmartRouter.exactInputSingle(amountIn=${usdtCost} USDT, amountOut=${effectiveCreditedSpk.toFixed(5)} SPK, fee=500, pool=${poolAddr}, router=${routerAddr})`,
        timestamp: new Date().toISOString(),
      };

      // Refresh live on-chain SPK, USDT, and BNB balances immediately
      fetchOnChainBalances(userAddr).catch(() => {});

      // Exact mined SPIKE credited to user's wallet SPIKE balance
      let currentSpk = 0;
      try {
        const stored = localStorage.getItem(`spike_spk_${userAddr.toLowerCase()}`);
        if (stored !== null && !isNaN(Number(stored))) currentSpk = Number(stored);
      } catch {}
      const newSpkBalance = +(currentSpk + effectiveCreditedSpk).toFixed(5);

      setClaimedNotice(true);
      setLastAutoBuyTx(finalTx);
      setShowClaimSuccessModal(true);
      setAutoBuyNotice(`⚡ Reward Claimed On-Chain: +${effectiveCreditedSpk.toFixed(5)} SPK swapped via Nodescan V3 Router directly to your BSC wallet! Next 24h cycle active.`);
      setAccumulatedSpike(0);
      setAccumulatedUsdt(0);

      const nextCycleStart = Date.now();
      setCycleStartTime(nextCycleStart);
      setSecondsRemaining(86400);

      try {
        localStorage.setItem(`spike_spk_${userAddr.toLowerCase()}`, String(newSpkBalance));
        if (walletAddress) {
          localStorage.setItem(`spike_mining_active_${walletAddress.toLowerCase()}`, 'true');
          localStorage.setItem(`spike_cycle_start_${walletAddress.toLowerCase()}`, String(nextCycleStart));
          localStorage.removeItem(`spike_accumulated_spk_${walletAddress.toLowerCase()}`);
          localStorage.removeItem(`spike_accumulated_usdt_${walletAddress.toLowerCase()}`);
        }
      } catch {}

      // Sync new SPK balance and next cycle start to backend database & Firestore
      fetch('/api/user/sync-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: userAddr,
          balanceSpk: newSpkBalance,
          miningCycleStartTime: nextCycleStart,
        }),
      }).catch(() => {});

      // Persist claim record directly to Cloud Firestore 'transactions' for Admin Panel Claim Tracker
      try {
        const safeSlug = String(finalTx.txHash || finalTx.id || Date.now()).replace(/[^a-zA-Z0-9]/g, '').slice(0, 40);
        const claimDocId = `claim_${safeSlug}`;
        await setDoc(
          doc(firestoreDb, 'transactions', claimDocId),
          {
            id: claimDocId,
            userAddress: userAddr,
            txHash: finalTx.txHash || claimDocId,
            type: 'claim',
            amount: Number(effectiveCreditedSpk) || Number(spkToBuy) || 0,
            spkAmount: Number(effectiveCreditedSpk) || Number(spkToBuy) || 0,
            usdtAmount: Number(finalTx.usdtAmount) || usdtCost,
            currency: 'SPK',
            status: 'Confirmed',
            verifiedOnChain: true,
            blockNumber: Number(finalTx.blockNumber || 0),
            details: String(finalTx.details || 'Mining Reward Claim').slice(0, 300),
            timestamp: finalTx.timestamp || new Date().toISOString(),
            _syncedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      } catch (fsClaimErr) {
        console.warn('[Mining] Firestore claim sync notice:', fsClaimErr);
      }

      if (userAddr) {
        persistMiningStart({
          userAddress: userAddr,
          hashrateVh: activeHashrate,
          tierName: hashrateInfo?.level || 'Falcon Titan Apex',
          nodeName: 'Golden Hawk Cluster',
          treasuryContributionUsdt: 10.0,
        }).catch(() => {});
      }

      if (onAutoBuySuccess) {
        onAutoBuySuccess(finalTx, { ...(data?.wallet || {}), testnetSpk: newSpkBalance }, data?.token);
      }
      if (onClaimReward) {
        onClaimReward(finalTx.usdtAmount || usdtCost);
      }

      // Dispatch trade event so graph registers the smart contract auto-buy immediately
      window.dispatchEvent(
        new CustomEvent('spike_trade_executed', {
          detail: {
            fromToken: 'USDT',
            toToken: 'SPIKE',
            fromAmount: finalTx.usdtAmount || usdtCost,
            toAmount: effectiveCreditedSpk,
            walletAddress: userAddr,
          },
        })
      );

      // Dispatch balance update so headers and Dashboard Card 3 sync immediately
      window.dispatchEvent(
        new CustomEvent('spike_balance_updated', {
          detail: {
            address: userAddr.toLowerCase(),
            balanceSpk: newSpkBalance,
            balanceUsdt: finalTx.usdtAmount || usdtCost,
            claimedSpk: effectiveCreditedSpk,
          },
        })
      );

      setTimeout(() => setClaimedNotice(false), 8000);
      setTimeout(() => setAutoBuyNotice(null), 10000);
    } catch (err: any) {
      console.error('Claim completion error:', err);
      setAutoBuyNotice(null);
      setClaimErrorNotice(err?.message || 'Unable to finalize on-chain claim. Please check BscScan.');
    } finally {
      setIsAutoBuying(false);
      setClaimProgressStep(0);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8 w-full">
      {/* ============================================================
          SECTION 1: THE ROTATING 3D MINING MEDALLION SHOWPIECE
          (The user requested to ONLY keep the mining logo rotation in this section)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-b from-[#071322] via-[#0a1a2e] to-[#040e1a] border-2 p-6 sm:p-10 transition-all ${
          christmasThemeEnabled
            ? CHRISTMAS_SNOW_CARD_CLASS
            : 'border-[#D4AF37]/60 shadow-[0_0_50px_rgba(212,175,55,0.3)] animate-box-glow-gold'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={0} objectPosition="object-[50%_35%]" />
        {/* Background Energy Glows (hidden in Christmas snow theme) */}
        {!christmasThemeEnabled && (
          <>
            <div className="absolute -top-32 -left-32 w-96 h-96 bg-[#D4AF37]/15 rounded-full blur-[110px] pointer-events-none" />
            <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-[#00F0FF]/15 rounded-full blur-[110px] pointer-events-none" />
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full h-full bg-[radial-gradient(ellipse_at_center,rgba(0,240,255,0.06)_0%,transparent_70%)] pointer-events-none" />
            <div className="absolute inset-0 bg-[linear-gradient(to_right,#1c2b3b15_1px,transparent_1px),linear-gradient(to_bottom,#1c2b3b15_1px,transparent_1px)] bg-[size:24px_24px] pointer-events-none" />
          </>
        )}

        {/* Section Header: Centered & Prestigious */}
        <div className="relative z-10 flex flex-col items-center justify-center text-center space-y-2 pb-6">
          <div className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0d1f30]/90 border text-xs font-mono text-[#D4AF37] ${christmasThemeEnabled ? 'border-white/60 shadow-[0_0_14px_rgba(255,255,255,0.18)]' : 'border-[#D4AF37]/50 shadow-[0_0_15px_rgba(212,175,55,0.2)]'}`}>
            <span className="w-2 h-2 rounded-full bg-[#D4AF37] animate-pulse" />
            <span className="font-bold tracking-wider uppercase">Live 3D Medallion Hashrate Core</span>
            <span className={christmasThemeEnabled ? 'text-white/70' : 'text-[#94a3b8]/60'}>|</span>
            <span className="text-[#00F0FF] font-semibold">{is24hComplete ? '24H CYCLE COMPLETE' : isActivelyMining ? 'HASHING LIVE' : 'STANDBY'}</span>
          </div>

          {/* Rectangle Box with Outer Glow & Animation */}
          <div
            className={`relative overflow-hidden px-6 sm:px-10 py-3 sm:py-3.5 rounded-2xl bg-gradient-to-r from-[#081829]/95 via-[#0d2238]/90 to-[#071626]/95 border-2 transition-all flex items-center justify-center gap-3 ${
              christmasThemeEnabled
                ? 'border-white/75 shadow-[0_0_20px_rgba(255,255,255,0.22)]'
                : 'border-[#D4AF37]/70 shadow-[0_0_30px_rgba(212,175,55,0.4)] animate-box-glow-gold'
            }`}
          >
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,175,55,0.18)_0%,transparent_70%)] pointer-events-none" />

            <span className="material-symbols-outlined text-[20px] sm:text-[24px] text-[#D4AF37] animate-pulse">
              token
            </span>

            <h2 className="relative z-10 text-xl sm:text-2xl md:text-3xl lg:text-4xl font-extrabold font-headline tracking-tight text-white select-none">
              <span className="animate-shining-text">SPIKE Apex Mining Medallion</span>
            </h2>

            <span className="material-symbols-outlined text-[20px] sm:text-[24px] text-[#00F0FF] animate-pulse">
              cyclone
            </span>
          </div>
          <p className={`text-xs sm:text-sm max-w-xl leading-relaxed ${christmasThemeEnabled ? 'text-white' : 'text-[#94a3b8]'}`}>
            Multi-dimensional orbital validator matrix with 3D rotation physics running at 10X Turbo speed.
          </p>
        </div>

        {/* Center 3D Logo Rotation Stage */}
        <div className="relative z-10 flex flex-col items-center justify-center select-none py-4 sm:py-6">
          <div className="relative w-80 h-80 sm:w-96 sm:h-96 md:w-[420px] md:h-[420px] flex items-center justify-center">
            {/* Sonic Expanding Rings from Coin Center (Active only during ongoing 24h mining) */}
            {isActivelyMining && (
              <>
                <div
                  className="absolute inset-4 rounded-full border border-[#D4AF37]/35 pointer-events-none animate-ping"
                  style={{ animationDuration: isTurbo ? '1.4s' : '2.8s' }}
                />
                <div
                  className="absolute -inset-4 rounded-full border border-[#00F0FF]/30 pointer-events-none animate-pulse"
                  style={{ animationDuration: '2s' }}
                />
                <div className="absolute -inset-10 rounded-full border border-dashed border-[#D4AF37]/20 pointer-events-none animate-[spin_24s_linear_infinite]" />
              </>
            )}

            {/* Glowing Golden & Cyan Backdrop Vortex */}
            <div
              className={`absolute inset-6 rounded-full transition-all duration-700 blur-2xl ${
                isActivelyMining
                  ? isTurbo
                    ? 'bg-gradient-to-tr from-[#D4AF37]/45 via-amber-400/40 to-[#00F0FF]/35 scale-110'
                    : 'bg-gradient-to-tr from-[#D4AF37]/25 via-amber-500/20 to-[#00F0FF]/25 scale-100'
                  : is24hComplete
                  ? 'bg-gradient-to-tr from-[#D4AF37]/40 via-amber-400/30 to-[#00F0FF]/25 scale-100 animate-pulse'
                  : 'bg-transparent scale-90'
              }`}
            />

            {/* The Center SPIKE Gold Medallion Coin */}
            <div
              className={`relative z-20 w-48 h-48 sm:w-56 sm:h-56 md:w-64 md:h-64 rounded-full transition-all duration-500 ${
                isActivelyMining
                  ? 'animate-[coin3DTilt_8s_ease-in-out_infinite]'
                  : is24hComplete
                  ? 'scale-100 ring-4 ring-[#D4AF37] shadow-[0_0_40px_rgba(212,175,55,0.7)]'
                  : 'scale-95 grayscale opacity-80'
              }`}
              style={{
                boxShadow: isActivelyMining
                  ? isTurbo
                    ? '0 0 50px rgba(212,175,55,0.7), inset 0 0 25px rgba(0,240,255,0.4)'
                    : '0 0 35px rgba(212,175,55,0.5), inset 0 0 15px rgba(0,240,255,0.3)'
                  : is24hComplete
                  ? '0 0 45px rgba(212,175,55,0.85), inset 0 0 20px rgba(212,175,55,0.45)'
                  : 'none',
              }}
            >
              {/* Outer Serrated Gold Coin Rim */}
              <div className="absolute inset-0 rounded-full border-[5px] border-[#D4AF37] ring-4 ring-[#ffe088]/40 shadow-2xl bg-gradient-to-b from-[#1a2d42] to-[#040e1b] overflow-hidden flex items-center justify-center">
                <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(255,224,136,0.3)_0%,transparent_60%)] pointer-events-none" />

                <div
                  className={`absolute inset-2 rounded-full bg-gradient-to-tr from-[#020b17] via-[#0a2747] to-[#04162c] border-2 border-[#00F0FF]/40 overflow-hidden flex items-center justify-center ${
                    isActivelyMining ? 'animate-[vortexSwirl_16s_linear_infinite]' : ''
                  }`}
                >
                  <svg
                    viewBox="0 0 200 200"
                    className="absolute inset-0 w-full h-full opacity-60 pointer-events-none"
                  >
                    <defs>
                      <linearGradient id="sonicGold" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#00F0FF" stopOpacity="0.8" />
                        <stop offset="50%" stopColor="#D4AF37" stopOpacity="0.9" />
                        <stop offset="100%" stopColor="#00F0FF" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M 30,100 C 50,40 150,40 170,100 C 150,160 50,160 30,100 Z"
                      fill="none"
                      stroke="url(#sonicGold)"
                      strokeWidth="2.5"
                      strokeDasharray="18 10"
                    />
                    <path
                      d="M 50,100 C 70,60 130,60 150,100 C 130,140 70,140 50,100 Z"
                      fill="none"
                      stroke="#00F0FF"
                      strokeWidth="1.5"
                      strokeDasharray="8 6"
                      opacity="0.8"
                    />
                  </svg>
                </div>

                <img
                  src={SPIKE_LOGO_URL}
                  alt="SPIKE Gold Medallion"
                  className="relative z-10 w-40 h-40 sm:w-48 sm:h-48 md:w-56 md:h-56 object-contain drop-shadow-[0_0_20px_rgba(212,175,55,0.7)] select-none pointer-events-none"
                  referrerPolicy="no-referrer"
                />

                {isStriking && (
                  <div className="absolute inset-0 bg-[#ffe088] rounded-full animate-ping opacity-80 pointer-events-none z-30" />
                )}

                {/* Active Hashrate Floating Badge */}
                <div className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-30 bg-[#061424]/95 backdrop-blur-md border px-4 py-1.5 rounded-full flex items-center gap-2 whitespace-nowrap shadow-xl ${
                  is24hComplete
                    ? 'border-amber-400/60 shadow-[0_0_15px_rgba(245,158,11,0.5)] animate-pulse'
                    : 'border-[#00F0FF]/50 shadow-[0_0_15px_rgba(0,240,255,0.4)]'
                }`}>
                  <span className={`w-2 h-2 rounded-full animate-pulse ${is24hComplete ? 'bg-amber-400' : 'bg-[#00F0FF]'}`}></span>
                  <span className={`text-xs font-headline font-extrabold tabular-nums tracking-wide ${is24hComplete ? 'text-amber-300' : 'text-[#00F0FF]'}`}>
                    {is24hComplete ? '24H STOPPED' : `${activeHashrate} ${activeUnit}`}
                  </span>
                  <span className="text-xs font-headline text-[#D4AF37] uppercase font-bold">
                    {is24hComplete ? 'CLAIM TO RESUME' : activeLevel}
                  </span>
                </div>
              </div>
            </div>

            {/* 3 Rotating Copies of Official SPIKE Logo Medallion */}
            <div
              className={`absolute inset-0 pointer-events-none transition-all duration-700 ${
                isActivelyMining
                  ? isTurbo
                    ? 'animate-[spin_12s_linear_infinite]'
                    : 'animate-[spin_20s_linear_infinite]'
                  : is24hComplete
                  ? 'opacity-90'
                  : 'opacity-40'
              }`}
            >
              <div className="absolute -top-4 left-1/2 -translate-x-1/2 pointer-events-auto group">
                <div className="relative flex items-center justify-center">
                  <div className={`w-13 h-13 sm:w-14 sm:h-14 rounded-full p-1 bg-gradient-to-tr from-[#0d1d2c] via-[#122130] to-[#0a0f1d] border-2 border-[#D4AF37] backdrop-blur-md transition-transform duration-300 group-hover:scale-110 ${
                    is24hComplete ? 'shadow-[0_0_28px_rgba(212,175,55,0.9)] animate-pulse' : 'shadow-[0_0_24px_rgba(212,175,55,0.8)]'
                  }`}>
                    <img
                      src={SPIKE_LOGO_URL}
                      alt="SPIKE Validator Copy 1"
                      onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                      className="w-full h-full object-contain drop-shadow-[0_2px_8px_rgba(212,175,55,0.7)]"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <span className="absolute -top-1.5 -right-1.5 text-[#D4AF37] text-xs font-bold animate-pulse drop-shadow-[0_0_8px_#D4AF37]">
                    ✦
                  </span>
                  <div className="absolute inset-0 rounded-full bg-[#D4AF37]/25 blur-md pointer-events-none"></div>
                </div>
              </div>
            </div>

            <div
              className={`absolute inset-0 pointer-events-none transition-all duration-700 ${
                isActivelyMining
                  ? isTurbo
                    ? 'animate-[spin_15s_linear_infinite_reverse]'
                    : 'animate-[spin_26s_linear_infinite_reverse]'
                  : is24hComplete
                  ? 'opacity-90'
                  : 'opacity-40'
              }`}
            >
              <div className="absolute bottom-5 -left-4 pointer-events-auto group">
                <div className="relative flex items-center justify-center">
                  <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full p-0.5 bg-gradient-to-br from-[#0d1d2c] to-[#051424] border-2 border-[#00F0FF] shadow-[0_0_20px_rgba(0,240,255,0.85)] backdrop-blur-md transition-transform duration-300 group-hover:scale-110">
                    <img
                      src={SPIKE_LOGO_URL}
                      alt="SPIKE Validator Copy 2"
                      onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                      className="w-full h-full object-contain drop-shadow-[0_2px_8px_rgba(0,240,255,0.8)]"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <span className="absolute -top-1 -left-1 text-[#00F0FF] text-[11px] font-bold drop-shadow-[0_0_8px_#00F0FF]">
                    ✦
                  </span>
                  <div className="absolute inset-0 rounded-full bg-[#00F0FF]/30 blur-md pointer-events-none"></div>
                </div>
              </div>
            </div>

            <div
              className={`absolute inset-0 pointer-events-none transition-all duration-700 ${
                isActivelyMining
                  ? isTurbo
                    ? 'animate-[spin_18s_linear_infinite]'
                    : 'animate-[spin_32s_linear_infinite]'
                  : is24hComplete
                  ? 'opacity-90'
                  : 'opacity-40'
              }`}
            >
              <div className="absolute bottom-4 -right-4 pointer-events-auto group">
                <div className="relative flex items-center justify-center">
                  <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full p-1 bg-gradient-to-tr from-[#0a0f1d] via-[#122130] to-[#0d1d2c] border-2 border-[#D4AF37]/90 shadow-[0_0_20px_rgba(212,175,55,0.7)] backdrop-blur-md transition-transform duration-300 group-hover:scale-110">
                    <img
                      src={SPIKE_LOGO_URL}
                      alt="SPIKE Validator Copy 3"
                      onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                      className="w-full h-full object-contain drop-shadow-[0_2px_8px_rgba(212,175,55,0.7)]"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <span className="absolute -bottom-1 -right-1 text-[#D4AF37] text-[10px] font-bold drop-shadow-[0_0_8px_#D4AF37]">
                    ✧
                  </span>
                  <div className="absolute inset-0 rounded-full bg-[#D4AF37]/25 blur-md pointer-events-none"></div>
                </div>
              </div>
            </div>

            {/* Orbiting Orbital Trail Rings */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none opacity-40"
              viewBox="0 0 320 320"
            >
              <ellipse
                cx="160"
                cy="160"
                rx="140"
                ry="100"
                fill="none"
                stroke="url(#orbitGoldGrad)"
                strokeWidth="1.5"
                strokeDasharray="6 8"
                transform="rotate(-15 160 160)"
              />
              <defs>
                <linearGradient id="orbitGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#00F0FF" />
                  <stop offset="50%" stopColor="#D4AF37" />
                  <stop offset="100%" stopColor="#00F0FF" stopOpacity="0.2" />
                </linearGradient>
              </defs>
            </svg>
          </div>

          {/* Dynamic Flight HUD Indicator */}
          <div className="mt-4 text-center space-y-1.5">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-xs font-mono font-bold text-[#D4AF37] shadow-sm">
              <span className="material-symbols-outlined text-[15px] animate-bounce text-[#D4AF37]">
                auto_awesome
              </span>
              <span>
                {strikeNotice ||
                  (is24hComplete
                    ? '⚡ 24H CYCLE FINISHED · MINING STOPPED (CLAIM REWARD TO RESUME)'
                    : isActivelyMining
                    ? `⚡ MINING ACTIVE · ${activeHashrate} ${activeUnit} [${activeLevel}] · TARGET: 1 SPK in ${targetDays}d`
                    : 'MINING PAUSED · CORE ON STANDBY')}
              </span>
              <span className="material-symbols-outlined text-[15px] animate-bounce text-[#D4AF37]">
                auto_awesome
              </span>
            </div>

            <div className={`text-xs ${mutedSlate} font-mono`}>
              Validator Protocol Tier: <strong className="text-white">{activeLevel}</strong> · Block #{currentBlock.toLocaleString()} Verified ({lastBlockTime})
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================
          SECTION 2: 24-HOUR MINING LOOT & REWARD CLAIM STATION
          (Dedicated separate section for claiming mined SPK rewards)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-b from-[#081729] via-[#0b1f35] to-[#061220] border-2 p-6 sm:p-8 transition-all space-y-6 ${
          christmasThemeEnabled
            ? CHRISTMAS_SNOW_CARD_CLASS
            : 'border-[#00F0FF]/50 shadow-[0_0_35px_rgba(0,240,255,0.22)] animate-box-glow-cyan'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={1} objectPosition="object-[50%_55%]" />
        {/* Ambient Top Glow (hidden in Christmas snow theme) */}
        {!christmasThemeEnabled && (
          <>
            <div className="absolute -top-24 -right-24 w-80 h-80 bg-[#00F0FF]/15 rounded-full blur-[100px] pointer-events-none" />
            <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-[#D4AF37]/10 rounded-full blur-[100px] pointer-events-none" />
          </>
        )}

        {/* Section Header */}
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1c3852]/80 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#00F0FF]/15 border border-[#00F0FF]/40 text-[#00F0FF] flex items-center justify-center shadow-[0_0_15px_rgba(0,240,255,0.25)]">
              <span className="material-symbols-outlined text-[22px]">paid</span>
            </div>
            <div>
              <h3 className="text-lg sm:text-xl font-bold font-headline text-white tracking-tight">
                24-Hour Mining Loot &amp; Reward Claim Station
              </h3>
              <p className={`text-xs ${mutedSlate} font-body`}>
                Auto-accruing BEP-20 SPIKE yield. Claim tokens to route directly via Nodescan V3.
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0a1828] border border-[#00F0FF]/30 text-xs font-mono text-[#00F0FF] self-start sm:self-center">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00F0FF] animate-pulse" />
            <span>Nodescan Smart Routing</span>
          </div>
        </div>

        {/* Main Yield Numbers & Primary Action Button */}
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          {/* Yield Display */}
          <div className="md:col-span-7 space-y-1.5">
            <div className={`text-xs ${mutedText} font-body font-semibold uppercase tracking-wider flex items-center gap-2`}>
              <span className="material-symbols-outlined text-[15px] text-[#D4AF37]">toll</span>
              <span>Available Mined Reward</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-3xl sm:text-4xl lg:text-5xl font-extrabold font-headline tracking-tight tabular-nums text-transparent bg-clip-text bg-gradient-to-r from-white via-[#ffe088] to-[#D4AF37]">
                +{currentMinedSpk.toFixed(5)}
              </span>
              <span className="text-xl font-bold font-headline text-[#D4AF37]">SPK</span>
              <span className="text-sm font-body text-emerald-400 font-bold bg-emerald-500/10 px-2.5 py-0.5 rounded-lg border border-emerald-500/30">
                ≈ ${currentMinedUsdt.toFixed(4)} USDT
              </span>
            </div>

            <p className={`text-xs ${mutedText} font-body pt-1`}>
              Yield is computed every second by Stratum Hashrate Core and locked until claimed or cycle completes.
            </p>
          </div>

          {/* Action / Claim Button */}
          <div className="md:col-span-5 flex flex-col items-stretch md:items-end gap-2">
            {!isMining ? (
              <div className="w-full flex flex-col items-stretch md:items-end gap-1.5">
                <button
                  onClick={onOpenDepositModal}
                  className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#f59e0b] hover:from-[#ffe088] hover:to-[#D4AF37] text-[#0A0F1D] font-headline font-extrabold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(212,175,55,0.4)] hover:scale-102 cursor-pointer active:scale-95"
                >
                  <span className="material-symbols-outlined text-[20px]">payments</span>
                  <span>Deposit 20 USDT to Start 24h Mining</span>
                </button>
              </div>
            ) : !is24hComplete && secondsRemaining > 0 ? (
              <div className="w-full flex flex-col items-stretch md:items-end gap-1.5">
                <button
                  disabled={true}
                  className={`w-full sm:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-[#0c1e30] to-[#081523] border border-[#1b344c] hover:border-[#00F0FF]/40 ${mutedSlate} font-headline font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-not-allowed select-none shadow-inner transition-all`}
                  title="24-hour mining cycle active. Mining stops automatically after 24 hours. Claiming your rewards will restart the next 24-hour cycle."
                >
                  <span className="material-symbols-outlined text-[18px] text-amber-400 animate-spin" style={{ animationDuration: '4s' }}>
                    hourglass_top
                  </span>
                  <span className="font-body">
                    Mining Active · Stops in <strong className="text-white font-bold font-mono">{formatCountdown(secondsRemaining)}</strong>
                  </span>
                </button>

                <div className={`text-xs font-body ${mutedText} text-center md:text-right`}>
                  Auto-stops at 24h · Claim rewards to restart mining
                </div>

                {/* Clean and elegant tester shortcut - ONLY visible to Root / Master Wallet */}
                {isRootWalletUser && (
                  <button
                    onClick={() => {
                      setSecondsRemaining(0);
                      setCycleStartTime(Date.now() - 86400000);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-[#00F0FF]/90 hover:text-[#00F0FF] hover:underline font-body cursor-pointer transition-colors self-center md:self-end pt-0.5"
                    title="Root Wallet Testing: Fast-forward 24h countdown to test 24h cycle halt & claim"
                  >
                    <span className="material-symbols-outlined text-[14px]">bolt</span>
                    <span>⚡ Fast-Forward 24h (Test Stop &amp; Claim)</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="w-full flex flex-col items-stretch md:items-end gap-1.5">
                <button
                  onClick={() => setShowApprovalModal(true)}
                  disabled={isAutoBuying}
                  className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] hover:brightness-110 text-[#0A0F1D] font-headline font-extrabold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-[0_0_35px_rgba(212,175,55,0.85),0_0_55px_rgba(0,240,255,0.35)] border-2 border-[#ffe088] cursor-pointer active:scale-95 hover:scale-102 animate-pulse"
                >
                  {isAutoBuying ? (
                    <>
                      <span className="w-4 h-4 border-2 border-[#0A0F1D] border-t-transparent rounded-full animate-spin" />
                      <span className="font-extrabold uppercase tracking-wider">Routing via Nodescan...</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[18px] text-[#0A0F1D] animate-bounce">
                        stars
                      </span>
                      <span className="font-extrabold tracking-wider uppercase">
                        ⚡ Claim {dailySpkYield} SPK (Claim by Nodescan)
                      </span>
                    </>
                  )}
                </button>

                <div className="text-xs font-body text-emerald-400 font-semibold text-center md:text-right flex items-center justify-center md:justify-end gap-1">
                  <span className="material-symbols-outlined text-[14px]">check_circle</span>
                  <span>Claim via Nodescan Engine &amp; Smart Contract</span>
                </div>

                {/* Root Wallet re-arm shortcut */}
                {isRootWalletUser && (
                  <button
                    onClick={() => {
                      const now = Date.now();
                      setCycleStartTime(now);
                      setSecondsRemaining(86400);
                      try {
                        if (walletAddress) {
                          localStorage.setItem(`spike_cycle_start_${walletAddress.toLowerCase()}`, String(now));
                        }
                      } catch {}
                    }}
                    className="inline-flex items-center gap-1 text-xs text-amber-400/90 hover:text-amber-300 hover:underline font-body cursor-pointer transition-colors self-center md:self-end pt-0.5"
                    title="Root Wallet Testing: Re-arm fresh 24h countdown without claiming"
                  >
                    <span className="material-symbols-outlined text-[14px]">replay</span>
                    <span>Re-arm 24h Timer (Root Test)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 24-Hour Progress Bar */}
        <div className="relative z-10 pt-2 space-y-2">
          <div className={`flex items-center justify-between text-xs font-body ${mutedSlate}`}>
            <div className="flex items-center gap-2">
              <span className="text-[#00F0FF] font-semibold">24-Hour Cycle Progress:</span>
              <span className="text-white font-bold font-mono">{cycleProgressPct.toFixed(1)}%</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`${mutedText} font-medium`}>Target 24h Cap:</span>
              <span className="text-[#D4AF37] font-bold font-headline">{dailySpkYield} SPK</span>
            </div>
          </div>

          <div className="w-full bg-[#0a1a2b] h-3 rounded-full overflow-hidden p-0.5 border border-[#1c354e]">
            <div
              className={`h-full rounded-full transition-all duration-700 ${
                is24hComplete
                  ? 'bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] w-full shadow-[0_0_12px_rgba(212,175,55,0.7)] animate-pulse'
                  : isMining
                  ? 'bg-gradient-to-r from-emerald-400 via-[#00F0FF] to-[#D4AF37]'
                  : 'bg-transparent w-0'
              }`}
              style={{
                width: !isMining ? '0%' : is24hComplete ? '100%' : `${cycleProgressPct}%`,
              }}
            />
          </div>

          {/* Real-time Claim Status & Error Notification */}
          {claimErrorNotice && (
            <div className="mt-2.5 p-3.5 rounded-xl bg-rose-950/75 border border-rose-500/50 flex items-start justify-between gap-2 text-xs font-body text-rose-200 shadow-md">
              <div className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[18px] text-rose-400 shrink-0 mt-0.5">error</span>
                <span>{claimErrorNotice}</span>
              </div>
              <button
                onClick={() => setClaimErrorNotice(null)}
                className="text-rose-300 hover:text-white shrink-0"
                title="Dismiss"
              >
                <span className="material-symbols-outlined text-[15px]">close</span>
              </button>
            </div>
          )}

          {autoBuyNotice && !lastAutoBuyTx && (
            <div className="mt-2.5 p-3.5 rounded-xl bg-cyan-950/70 border border-[#00F0FF]/40 flex items-center gap-2 text-xs font-body text-[#7df4ff] shadow-md">
              <span className="w-3.5 h-3.5 border-2 border-[#00F0FF] border-t-transparent rounded-full animate-spin shrink-0" />
              <span>{autoBuyNotice}</span>
            </div>
          )}

          {autoBuyNotice && lastAutoBuyTx && (
            <div className="mt-2.5 p-3.5 rounded-xl bg-emerald-950/70 border border-emerald-500/50 flex flex-wrap items-center justify-between gap-2 text-xs font-body text-emerald-300 shadow-md">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-emerald-400">check_circle</span>
                <span>{autoBuyNotice}</span>
              </div>
              <a
                href={`https://bscscan.com/tx/${lastAutoBuyTx.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="text-[#00F0FF] hover:underline flex items-center gap-1 font-bold text-xs font-mono"
              >
                <span>BSCScan: {lastAutoBuyTx.txHash?.substring(0, 10)}...</span>
                <span className="material-symbols-outlined text-[13px]">open_in_new</span>
              </a>
            </div>
          )}
        </div>
      </section>

      {/* ============================================================
          SECTION 3: HASHRATE POWER & STRATUM CLUSTER TELEMETRY
          (Dedicated separate section for hashrate power & hardware telemetry)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-[#091829]/95 p-6 sm:p-8 transition-all space-y-6 ${
          christmasThemeEnabled
            ? `border-2 ${CHRISTMAS_SNOW_CARD_CLASS}`
            : 'border border-[#1d3852] shadow-xl animate-box-glow-blue'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={2} objectPosition="object-[50%_38%]" />
        {!christmasThemeEnabled && (
          <div className="absolute top-0 right-0 w-72 h-32 bg-gradient-to-bl from-[#00F0FF]/10 via-transparent to-transparent blur-2xl pointer-events-none" />
        )}

        {/* Main Hash Power & Live Rate Card */}
        <div className={`relative z-10 ${christmasThemeEnabled ? CHRISTMAS_SNOW_SUBCARD_CLASS : 'bg-[#051424] border-[#1c2b3b] shadow-inner'} rounded-2xl p-5 md:p-6 border space-y-4`}>
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className={`text-xs ${mutedText} font-body font-semibold uppercase tracking-wider`}>
                  Active Hashrate Tier
                </span>
              </div>
              <div className="text-3xl sm:text-4xl font-extrabold font-headline text-white mt-1.5 tabular-nums tracking-tight flex items-baseline gap-2">
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-white via-[#7df4ff] to-[#00F0FF]">
                  {hashrateInfo?.hashrate ?? 100}
                </span>
                <span className="text-base sm:text-lg text-[#00F0FF] font-semibold">VH/s</span>
                <span className={`text-xs ${mutedText} font-body font-normal`}>
                  ({effectiveHashrate > 0 ? effectiveHashrate.toFixed(1) : '12.5'} TH/s cluster)
                </span>
              </div>
              <div className="text-xs font-body text-[#D4AF37] font-semibold mt-1 flex items-center gap-2">
                <span className="material-symbols-outlined text-[14px]">group</span>
                <span>{hashrateInfo?.directCount ?? 0} Direct Referrals</span>
              </div>
            </div>

            {/* Live Hash Equalizer Visualizer */}
            <div className="flex items-end gap-1.5 h-11 px-4 py-2 rounded-xl bg-[#0c1d2e] border border-[#1c2b3b]">
              {[40, 70, 95, 60, 85, 100, 75, 90, 65, 80].map((h, i) => (
                <div
                  key={i}
                  className={`w-1.5 rounded-full transition-all duration-300 ${
                    isActivelyMining
                      ? isTurbo
                        ? 'bg-gradient-to-t from-red-500 to-[#D4AF37]'
                        : 'bg-gradient-to-t from-[#00F0FF] to-[#7df4ff]'
                      : is24hComplete
                      ? 'bg-[#D4AF37]/50'
                      : 'bg-[#1c2b3b]'
                  }`}
                  style={{
                    height: isActivelyMining
                      ? `${Math.max(15, (h * (isTurbo ? 1.0 : 0.85)) % 100)}%`
                      : is24hComplete
                      ? '25%'
                      : '20%',
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* 3 Telemetry Metrics */}
        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
          <div className={`p-4 rounded-2xl border ${christmasThemeEnabled ? CHRISTMAS_SNOW_SUBCARD_CLASS : 'bg-[#0c1d2e] border-[#1c2b3b] shadow-sm'}`}>
            <div className={`text-xs ${mutedText} font-body font-semibold uppercase tracking-wider`}>ASIC Temp</div>
            <div className="text-lg font-bold font-headline text-emerald-400 mt-1">
              {isTurbo ? '71°C' : '64°C'}
            </div>
            <div className={`text-xs ${mutedText} font-body mt-0.5`}>Optimal Gold Zone</div>
          </div>

          <div className={`p-4 rounded-2xl border ${christmasThemeEnabled ? CHRISTMAS_SNOW_SUBCARD_CLASS : 'bg-[#0c1d2e] border-[#1c2b3b] shadow-sm'}`}>
            <div className={`text-xs ${mutedText} font-body font-semibold uppercase tracking-wider`}>Share Acceptance</div>
            <div className="text-lg font-bold font-headline text-[#00F0FF] mt-1">99.98%</div>
            <div className={`text-xs ${mutedText} font-body mt-0.5`}>{sharesCount.toLocaleString()} shares</div>
          </div>

          <div className={`p-4 rounded-2xl border ${christmasThemeEnabled ? CHRISTMAS_SNOW_SUBCARD_CLASS : 'bg-[#0c1d2e] border-[#1c2b3b] shadow-sm'}`}>
            <div className={`text-xs ${mutedText} font-body font-semibold uppercase tracking-wider`}>Stratum Latency</div>
            <div className="text-lg font-bold font-headline text-[#D4AF37] mt-1">18ms</div>
            <div className={`text-xs ${mutedText} font-body mt-0.5`}>BNB Smart Chain</div>
          </div>
        </div>

        {/* Quick Action Footer */}
        <div className={`relative z-10 flex flex-wrap items-center justify-between gap-3 text-xs ${mutedSlate} pt-2 border-t border-[#182a3d] font-body`}>
          <div className="flex items-center gap-1.5 font-body text-xs">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Algorithm: SHA-256 (Stratum+SSL)</span>
            <span>·</span>
            <span className="text-[#00F0FF] font-semibold">Zero Slashing Guarantee</span>
          </div>

          {onDeployMoreNodes && (
            <button
              onClick={onDeployMoreNodes}
              className="text-[#00F0FF] hover:underline font-headline font-bold flex items-center gap-1 cursor-pointer"
            >
              <span>Deploy Additional ASIC Nodes ($15)</span>
              <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
            </button>
          )}
        </div>
      </section>

      {/* Smart Contract Claim & Auto-Buy Execution Modal */}
      {showApprovalModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-md bg-gradient-to-b from-[#0a1726] to-[#040e1b] border-2 border-[#D4AF37] rounded-3xl p-6 shadow-[0_0_50px_rgba(212,175,55,0.45)] text-white space-y-4 overflow-hidden">
            <div className="absolute -top-20 -right-20 w-48 h-48 bg-[#D4AF37]/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -left-20 w-48 h-48 bg-[#00F0FF]/20 rounded-full blur-3xl pointer-events-none" />

            <div className="flex items-center justify-between border-b border-[#1c2b3b] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#D4AF37] to-[#00F0FF] flex items-center justify-center text-[#0A0F1D] font-bold shadow-md">
                  <span className="material-symbols-outlined text-[22px]">currency_exchange</span>
                </div>
                <div>
                  <h3 className="font-headline font-bold text-base text-white">Claim Mined SPIKE</h3>
                  <p className="text-xs text-[#00F0FF] font-body font-medium">Nodescan V3 Routing Engine</p>
                </div>
              </div>
              <button
                onClick={() => setShowApprovalModal(false)}
                className="w-8 h-8 rounded-full bg-[#122130] hover:bg-[#1c2b3b] text-gray-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-[#061423] border border-[#1c2b3b] space-y-2.5 font-body text-xs">
              <div className="flex items-center justify-between text-[#94a3b8]">
                <span>Routing Action:</span>
                <span className="text-emerald-400 font-bold font-mono">claimTokensForNodescan</span>
              </div>
              <div className="flex items-center justify-between text-[#94a3b8]">
                <span>Tokens to Receive:</span>
                <span className="text-emerald-400 font-extrabold text-sm font-headline">
                  +{(is24hComplete ? dailySpkYield : (currentMinedSpk > 0 ? currentMinedSpk : dailySpkYield)).toFixed(5)} SPK
                </span>
              </div>
              <div className="flex items-center justify-between text-[#94a3b8]">
                <span>Liquidity Value:</span>
                <span className="text-[#D4AF37] font-bold font-headline">
                  ≈ ${(((is24hComplete ? dailySpkYield : (currentMinedSpk > 0 ? currentMinedSpk : dailySpkYield))) * 1.12).toFixed(4)} USDT
                </span>
              </div>
              <div className="flex items-center justify-between text-[#94a3b8]">
                <span>Beneficiary Wallet:</span>
                <span className="text-white truncate max-w-[170px] font-mono">
                  {walletAddress || '0x71C8a914B97e889F12A0987cB32456Fa12349A2'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[#94a3b8] pt-1.5 border-t border-[#1c2b3b]/60">
                <span>Network Gas:</span>
                <span className="text-emerald-400 font-semibold">Sponsored · 0.00015 BNB ($0.09)</span>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                onClick={() => setShowApprovalModal(false)}
                className="flex-1 py-3 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] text-[#94a3b8] hover:text-white font-headline text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setShowApprovalModal(false);
                  handleClaim();
                }}
                disabled={isAutoBuying}
                className="flex-1 py-3 rounded-xl bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] text-[#0A0F1D] font-headline font-extrabold text-xs sm:text-sm shadow-[0_0_20px_rgba(212,175,55,0.4)] hover:brightness-110 flex items-center justify-center gap-1.5 cursor-pointer transition-all hover:scale-102"
              >
                <span className="material-symbols-outlined text-[18px]">check_circle</span>
                <span>Confirm &amp; Claim SPK</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PancakeSwap Auto-Buy Claim Confirmation Modal */}
      {showClaimSuccessModal && lastAutoBuyTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-lg bg-[#0a1726] border-2 border-[#D4AF37] rounded-3xl p-6 md:p-8 shadow-[0_0_50px_rgba(212,175,55,0.35)] overflow-hidden">
            {/* Background Glow */}
            <div className="absolute -top-24 -right-24 w-60 h-60 bg-[#D4AF37]/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-24 -left-24 w-60 h-60 bg-[#00F0FF]/20 rounded-full blur-3xl pointer-events-none" />

            {/* Header Icon */}
            <div className="flex items-center justify-between pb-4 border-b border-[#1c2b3b]">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400 flex items-center justify-center text-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.4)]">
                  <span className="material-symbols-outlined text-[28px]">verified</span>
                </div>
                <div>
                  <h3 className="text-lg font-headline font-bold text-white">24h Mined Yield Claimed!</h3>
                  <p className="text-xs text-emerald-400 font-body font-medium flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>Auto-Bought via Nodescan Router &amp; Minted to Wallet</span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowClaimSuccessModal(false)}
                className="w-8 h-8 rounded-full bg-[#122130] hover:bg-[#1c2b3b] text-gray-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Summary Details */}
            <div className="my-5 space-y-3 font-body text-xs">
              <div className="p-4 rounded-2xl bg-[#071322] border border-emerald-500/40 text-center space-y-1">
                <span className="text-xs text-slate-400 uppercase tracking-wider block font-medium">SPIKE Tokens Credited to Balance</span>
                <span className="text-3xl font-extrabold font-headline text-emerald-400 tabular-nums">
                  +{Number(lastAutoBuyTx.spkAmount).toFixed(5)} SPK
                </span>
                <span className="text-xs text-[#D4AF37] block font-semibold font-headline">
                  ≈ ${Number(lastAutoBuyTx.usdtAmount).toFixed(4)} USDT Swapped on Nodescan V3
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#0c1d2e] border border-[#1c2b3b] space-y-2">
                <div className="flex items-center justify-between text-[#94a3b8]">
                  <span>Nodescan Pool (Pair):</span>
                  <div className="flex items-center gap-1">
                    <span className="text-[#D4AF37] font-bold font-mono">0xdB75...2F3c</span>
                    <button
                      onClick={() => {
                        if (navigator.clipboard) {
                          navigator.clipboard.writeText('0xdB75fAB72e56492CFE870344D115C57047992F3c');
                          setCopiedRouterModal(true);
                          setTimeout(() => setCopiedRouterModal(false), 2000);
                        }
                      }}
                      className="text-gray-400 hover:text-white cursor-pointer ml-1"
                      title="Copy Nodescan Pool Address"
                    >
                      <span className="material-symbols-outlined text-[13px]">
                        {copiedRouterModal ? 'check' : 'content_copy'}
                      </span>
                    </button>
                    <a
                      href="https://bscscan.com/address/0xdB75fAB72e56492CFE870344D115C57047992F3c"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#94a3b8] hover:text-[#00F0FF] ml-0.5"
                      title="View Pool on BSCScan"
                    >
                      <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                    </a>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[#94a3b8]">
                  <span>Nodescan Router:</span>
                  <div className="flex items-center gap-1">
                    <span className="text-[#00F0FF] font-bold">0x13f4...8Dd4</span>
                    <a
                      href="https://bscscan.com/address/0x13f4EA83D0bd40E75C8222255bc855a974568Dd4"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#94a3b8] hover:text-white ml-0.5"
                      title="View Router on BSCScan"
                    >
                      <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                    </a>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[#94a3b8]">
                  <span>Beneficiary Wallet:</span>
                  <span className="text-white truncate max-w-[200px]">
                    {walletAddress || '0x71C8a914B97e889F12A0987cB32456Fa12349A2'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[#94a3b8]">
                  <span>Tx Hash:</span>
                  <a
                    href={`https://bscscan.com/tx/${lastAutoBuyTx.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#00F0FF] hover:underline flex items-center gap-1 font-bold truncate max-w-[200px]"
                  >
                    <span>{lastAutoBuyTx.txHash ? `${lastAutoBuyTx.txHash.substring(0, 10)}...${lastAutoBuyTx.txHash.substring(lastAutoBuyTx.txHash.length - 6)}` : '0xConfirmed'}</span>
                    <span className="material-symbols-outlined text-[12px]">open_in_new</span>
                  </a>
                </div>

                <div className="flex items-center justify-between text-[#94a3b8]">
                  <span>Status:</span>
                  <span className="text-emerald-400 font-bold flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">check_circle</span>
                    <span>Confirmed on BNB Smart Chain · Next 24h Cycle Started</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Footer Close Button */}
            <button
              onClick={() => setShowClaimSuccessModal(false)}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#D4AF37] via-[#ffe088] to-[#00F0FF] text-[#0A0F1D] font-headline font-extrabold text-sm shadow-[0_0_20px_rgba(212,175,55,0.4)] hover:brightness-110 transition-all cursor-pointer"
            >
              Done · Return to Dashboard
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
