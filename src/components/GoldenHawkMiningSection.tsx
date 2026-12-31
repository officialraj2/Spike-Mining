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

  // Roadmap-style animated dotted cyan arrow connector between stacked boxes
  const renderNexusConnector = () => (
    <div className="relative flex flex-col items-center justify-center py-0.5 select-none pointer-events-none" aria-hidden="true">
      <svg className="w-8 h-9 sm:h-10 overflow-visible" viewBox="0 0 32 40">
        <line
          x1="16"
          y1="0"
          x2="16"
          y2="34"
          stroke="#00F0FF"
          strokeWidth="2.5"
          strokeDasharray="5 4"
          strokeLinecap="round"
          className="animate-flow-dash"
        />
        <polyline
          points="10,27 16,35 22,27"
          fill="none"
          stroke="#00F0FF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="relative -mt-1.5 flex items-center justify-center">
        <span className="absolute w-3.5 h-3.5 rounded-full bg-[#00F0FF]/80 shadow-[0_0_14px_#00F0FF] animate-ping" />
        <span className="relative w-2 h-2 rounded-full bg-[#00F0FF] shadow-[0_0_10px_#00F0FF]" />
      </div>
    </div>
  );

  return (
    <div className="flex flex-col w-full">
      {/* ============================================================
          SECTION 1A: SPIKE APEX MINING MEDALLION HEADER BOX
          (Separate box; "Live 3D Medallion Hashrate Core" badge removed)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#081829] via-[#0d2238] to-[#071626] border-2 px-6 sm:px-10 py-6 sm:py-8 transition-all flex flex-col items-center justify-center text-center gap-3 ${
          christmasThemeEnabled
            ? CHRISTMAS_SNOW_CARD_CLASS
            : 'border-[#D4AF37]/65 shadow-[0_0_40px_rgba(212,175,55,0.28)] animate-box-glow-gold'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={0} objectPosition="object-[50%_25%]" />
        {!christmasThemeEnabled && (
          <>
            <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(ellipse at top, rgba(212,175,55,0.18) 0%, transparent 70%)' }} />
            <div className="absolute -left-24 -top-24 w-64 h-64 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(212,175,55,0.18) 0%, transparent 68%)' }} />
            <div className="absolute -right-24 -bottom-24 w-64 h-64 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(0,240,255,0.14) 0%, transparent 68%)' }} />
          </>
        )}

        <h2 className="relative z-10 text-xl sm:text-2xl md:text-3xl lg:text-4xl font-extrabold font-headline tracking-tight text-white select-none">
          <span className="animate-shining-text">Welcome to The Spike Apex Mining Medallion</span>
        </h2>

        <p className={`relative z-10 text-xs sm:text-sm max-w-xl leading-relaxed ${christmasThemeEnabled ? 'text-white' : 'text-[#94a3b8]'}`}>
          Multi-dimensional orbital validator matrix with 3D rotation physics running at 10X Turbo speed.
        </p>
      </section>

      {renderNexusConnector()}

      {/* ============================================================
          SECTION 1B: COMPACT ELECTRIC-BLUE NEXUS MINING BOX
          (Roadmap-style electric cyan Nexus core, dot-matrix grid, laser sweep,
           radar wave, glowing satellite beacons & 3 orbiting SPIKE coins)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-b from-[#091a2e] via-[#051322] to-[#030b14] border-2 px-4 sm:px-8 py-9 sm:py-11 transition-all ${
          christmasThemeEnabled
            ? CHRISTMAS_SNOW_CARD_CLASS
            : 'border-[#00F0FF]/55 shadow-[0_0_50px_rgba(0,240,255,0.22)] animate-box-glow-cyan'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={2} objectPosition="object-[50%_40%]" />

        {/* Roadmap Signature Electric-Blue Backdrop Effects (hidden in Christmas snow theme) */}
        {!christmasThemeEnabled && (
          <>
            {/* Top Laser Sweep Stripe */}
            <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-[#00F0FF] to-transparent animate-laser-sweep pointer-events-none" />
            {/* Cyan Dot-Matrix Circuit Grid */}
            <div className="absolute inset-0 bg-[radial-gradient(#00F0FF_1px,transparent_1px)] [background-size:22px_22px] opacity-15 pointer-events-none" />
            {/* Soft Blue/Cyan Ambient Auras (zero-blur gradients for smooth Android FPS) */}
            <div className="absolute -top-24 -left-24 w-64 h-64 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(0,240,255,0.2) 0%, transparent 68%)' }} />
            <div className="absolute -bottom-24 -right-24 w-64 h-64 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(0,240,255,0.15) 0%, transparent 68%)' }} />
          </>
        )}

        {/* Compact Centered Electric-Blue Nexus Stage */}
        <div className="relative z-10 flex flex-col items-center justify-center select-none gap-6 sm:gap-7">
          <div className="relative w-56 h-56 sm:w-64 sm:h-64 md:w-72 md:h-72 my-2 sm:my-3 flex items-center justify-center">
            {/* Rotating Curved Engraved Gold Ring — Happy New Year 2027 */}
            <svg
              viewBox="0 0 320 320"
              aria-hidden="true"
              className="absolute -inset-7 sm:-inset-8 md:-inset-9 w-[calc(100%+3.5rem)] h-[calc(100%+3.5rem)] sm:w-[calc(100%+4rem)] sm:h-[calc(100%+4rem)] md:w-[calc(100%+4.5rem)] md:h-[calc(100%+4.5rem)] pointer-events-none select-none will-change-transform animate-[spin_34s_linear_infinite]"
            >
              <defs>
                <path
                  id="spike-ny2027-ring-path"
                  d="M 160,160 m -144,0 a 144,144 0 1,1 288,0 a 144,144 0 1,1 -288,0"
                />
                <linearGradient id="spike-ny2027-gold-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fff7d6" />
                  <stop offset="45%" stopColor="#e5be53" />
                  <stop offset="75%" stopColor="#d4af37" />
                  <stop offset="100%" stopColor="#f8df8c" />
                </linearGradient>
              </defs>
              {/* Subtle metallic bezel guide rings */}
              <circle cx="160" cy="160" r="154" fill="none" stroke="#D4AF37" strokeOpacity="0.28" strokeWidth="1" />
              <circle cx="160" cy="160" r="134" fill="none" stroke="#00F0FF" strokeOpacity="0.2" strokeWidth="0.9" strokeDasharray="3 5" />
              <text
                fontFamily="'Cinzel', 'Outfit', serif"
                fontSize="13.5"
                fontWeight="700"
                letterSpacing="2.6"
                fill="url(#spike-ny2027-gold-grad)"
                dominantBaseline="middle"
              >
                <textPath href="#spike-ny2027-ring-path" startOffset="25%" textAnchor="middle">
                  HAPPY NEW YEAR 2027
                </textPath>
              </text>
              <text
                fontFamily="'Cinzel', 'Outfit', serif"
                fontSize="13.5"
                fontWeight="700"
                letterSpacing="2.6"
                fill="url(#spike-ny2027-gold-grad)"
                dominantBaseline="middle"
              >
                <textPath href="#spike-ny2027-ring-path" startOffset="75%" textAnchor="middle">
                  HAPPY NEW YEAR 2027
                </textPath>
              </text>
              <text
                x="16"
                y="160"
                fontSize="14"
                fill="#00F0FF"
                textAnchor="middle"
                dominantBaseline="central"
              >
                ✦
              </text>
              <text
                x="304"
                y="160"
                fontSize="14"
                fill="#00F0FF"
                textAnchor="middle"
                dominantBaseline="central"
              >
                ✦
              </text>
            </svg>

            {/* Glowing Orbital Ring 1 with Cyan Satellite Beacon (Roadmap Style) */}
            <div
              className={`absolute inset-1 rounded-full border border-[#00F0FF]/30 pointer-events-none flex items-start justify-center will-change-transform ${
                isActivelyMining ? 'animate-spin [animation-duration:28s]' : ''
              }`}
            >
              <div className="w-2.5 h-2.5 rounded-full bg-[#00F0FF] shadow-[0_0_12px_#00F0FF] -mt-1.5 animate-ping" />
            </div>

            {/* Glowing Orbital Ring 2 (Dashed Gold Counter-Rotation) with Gold Beacon */}
            <div
              className={`absolute inset-6 rounded-full border border-dashed border-[#D4AF37]/30 pointer-events-none flex items-end justify-center will-change-transform ${
                isActivelyMining ? 'animate-spin [animation-duration:36s] [animation-direction:reverse]' : ''
              }`}
            >
              <div className="w-2 h-2 rounded-full bg-[#D4AF37] shadow-[0_0_10px_#D4AF37] -mb-1" />
            </div>

            {/* Outer Subtle Cyan Halo Ring */}
            <div className="absolute -inset-2 rounded-full border border-[#00F0FF]/10 pointer-events-none" />

            {/* Soft Cyan-Blue Core Vortex Glow */}
            <div
              className={`absolute inset-12 rounded-full blur-2xl transition-all duration-700 pointer-events-none ${
                isActivelyMining
                  ? 'bg-[#00F0FF]/30 scale-110'
                  : is24hComplete
                  ? 'bg-[#D4AF37]/30 scale-100 animate-pulse'
                  : 'bg-[#00F0FF]/10 scale-90'
              }`}
            />

            {/* Center Roadmap-Style Electric-Blue Nexus Core with Radar Ripple */}
            <div
              onClick={handleStrikeBlock}
              title="Tap to pulse validator core"
              className="relative z-20 cursor-pointer group"
            >
              {/* Expanding Outward Radar Wave */}
              {isActivelyMining && (
                <div className="absolute -inset-3 rounded-full bg-[#00F0FF]/20 animate-radar-wave pointer-events-none" />
              )}

              <div
                className={`relative w-28 h-28 sm:w-32 sm:h-32 md:w-36 md:h-36 rounded-full bg-gradient-to-b from-[#0d2642] via-[#07192d] to-[#04101f] border-2 p-2.5 flex items-center justify-center transition-transform duration-300 group-hover:scale-105 ${
                  isActivelyMining
                    ? 'border-[#00F0FF] shadow-[0_0_42px_rgba(0,240,255,0.65),inset_0_0_18px_rgba(0,240,255,0.28)] animate-core-breathing'
                    : is24hComplete
                    ? 'border-[#D4AF37] shadow-[0_0_38px_rgba(212,175,55,0.7)]'
                    : 'border-[#00F0FF]/35 opacity-75 grayscale'
                }`}
              >
                {/* Internal Electric-Blue Sheen */}
                <div className="absolute inset-0 rounded-full bg-[radial-gradient(ellipse_at_30%_22%,rgba(0,240,255,0.32)_0%,transparent_58%)] pointer-events-none" />

                {/* Official SPIKE Medallion Logo */}
                <img
                  src={SPIKE_LOGO_URL}
                  alt="SPIKE Nexus Core"
                  onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                  className="relative z-10 w-full h-full object-contain filter drop-shadow-[0_0_16px_rgba(0,240,255,0.85)] select-none pointer-events-none"
                  referrerPolicy="no-referrer"
                />

                {isStriking && (
                  <div className="absolute inset-0 bg-[#00F0FF] rounded-full animate-ping opacity-65 pointer-events-none z-30" />
                )}
              </div>
            </div>

            {/* Orbiting Mini SPIKE Coin #1 — Outer Electric Cyan Ring */}
            <div
              className={`absolute inset-0 pointer-events-none transition-opacity duration-700 will-change-transform ${
                isActivelyMining
                  ? 'animate-[spin_9s_linear_infinite]'
                  : is24hComplete
                  ? 'opacity-95'
                  : 'opacity-45'
              }`}
            >
              <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1">
                <div className="relative flex items-center justify-center">
                  <div className="absolute inset-0 rounded-full bg-[#00F0FF]/45 blur-md" />
                  <div className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full p-[2.5px] bg-gradient-to-br from-[#a5f8ff] via-[#00F0FF] to-[#007799] shadow-[0_0_20px_rgba(0,240,255,0.9)]">
                    <div className="w-full h-full rounded-full bg-gradient-to-b from-[#0d2642] to-[#051221] flex items-center justify-center overflow-hidden p-1 border border-[#00F0FF]/40">
                      <img
                        src={SPIKE_LOGO_URL}
                        alt="SPIKE Orbit Coin 1"
                        onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                        className="w-full h-full object-contain drop-shadow-[0_0_8px_rgba(0,240,255,0.85)]"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Orbiting Mini SPIKE Coin #2 — Mid Gold Ring (Counter-Rotation) */}
            <div
              className={`absolute inset-3 pointer-events-none transition-opacity duration-700 will-change-transform ${
                isActivelyMining
                  ? 'animate-[spin_12s_linear_infinite_reverse]'
                  : is24hComplete
                  ? 'opacity-95'
                  : 'opacity-45'
              }`}
            >
              <div className="absolute bottom-2 left-0">
                <div className="relative flex items-center justify-center">
                  <div className="absolute inset-0 rounded-full bg-[#D4AF37]/40 blur-md" />
                  <div className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full p-[2.5px] bg-gradient-to-br from-[#ffe088] via-[#D4AF37] to-[#8a6a12] shadow-[0_0_18px_rgba(212,175,55,0.85)]">
                    <div className="w-full h-full rounded-full bg-gradient-to-b from-[#0e243a] to-[#051221] flex items-center justify-center overflow-hidden p-1 border border-[#ffe088]/35">
                      <img
                        src={SPIKE_LOGO_URL}
                        alt="SPIKE Orbit Coin 2"
                        onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                        className="w-full h-full object-contain drop-shadow-[0_0_6px_rgba(212,175,55,0.85)]"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Orbiting Mini SPIKE Coin #3 — Inner Bright Cyan Ring */}
            <div
              className={`absolute inset-5 pointer-events-none transition-opacity duration-700 will-change-transform ${
                isActivelyMining
                  ? 'animate-[spin_15s_linear_infinite]'
                  : is24hComplete
                  ? 'opacity-90'
                  : 'opacity-40'
              }`}
            >
              <div className="absolute bottom-1 right-1">
                <div className="relative flex items-center justify-center">
                  <div className="absolute inset-0 rounded-full bg-[#00F0FF]/40 blur-md" />
                  <div className="relative w-7 h-7 sm:w-8 sm:h-8 rounded-full p-[2px] bg-gradient-to-br from-[#cffaff] via-[#00F0FF] to-[#005f7a] shadow-[0_0_16px_rgba(0,240,255,0.8)]">
                    <div className="w-full h-full rounded-full bg-gradient-to-b from-[#0d2642] to-[#04101f] flex items-center justify-center overflow-hidden p-0.5 border border-[#00F0FF]/35">
                      <img
                        src={SPIKE_LOGO_URL}
                        alt="SPIKE Orbit Coin 3"
                        onError={(e) => { e.currentTarget.src = '/spike_logo.png'; }}
                        className="w-full h-full object-contain drop-shadow-[0_0_6px_rgba(0,240,255,0.8)]"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Clean Compact Telemetry Strip (Matching Roadmap Nexus Strip) */}
          <div className="w-full max-w-xl rounded-xl bg-[#0e2238]/90 border border-[#1c3854] backdrop-blur-md px-4 py-2.5 flex flex-wrap items-center justify-center sm:justify-between gap-x-5 gap-y-2 text-xs font-mono shadow-inner">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${is24hComplete ? 'bg-amber-400 animate-pulse' : isActivelyMining ? 'bg-[#00F0FF] animate-pulse' : 'bg-slate-500'}`} />
              <span className="text-slate-400">Speed</span>
              <span className={`font-extrabold tabular-nums ${is24hComplete ? 'text-amber-300' : 'text-[#00F0FF]'}`}>
                {is24hComplete ? 'STOPPED' : `${activeHashrate} ${activeUnit}`}
              </span>
            </div>

            <div className="hidden sm:block h-3.5 w-[1px] bg-[#1c3854]" />

            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">Tier</span>
              <span className="font-bold text-[#D4AF37] uppercase">{activeLevel}</span>
            </div>

            <div className="hidden sm:block h-3.5 w-[1px] bg-[#1c3854]" />

            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">Block</span>
              <span className="font-bold text-white tabular-nums">#{currentBlock.toLocaleString()}</span>
            </div>
          </div>
        </div>
      </section>

      {renderNexusConnector()}

      {/* ============================================================
          SECTION 2A: 24-HOUR MINING LOOT & REWARD CLAIM STATION HEADER BOX
          (Separate box; $ icon & Nodescan Smart Routing badge removed)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#081729] via-[#0d2238] to-[#061526] border-2 px-6 sm:px-8 py-5 sm:py-6 transition-all text-center ${
          christmasThemeEnabled
            ? CHRISTMAS_SNOW_CARD_CLASS
            : 'border-[#00F0FF]/50 shadow-[0_0_30px_rgba(0,240,255,0.2)]'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={1} objectPosition="object-[50%_50%]" />
        {!christmasThemeEnabled && (
          <>
            <div className="absolute -left-20 -top-20 w-56 h-56 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(0,240,255,0.14) 0%, transparent 68%)' }} />
            <div className="absolute -right-20 -bottom-20 w-56 h-56 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(212,175,55,0.12) 0%, transparent 68%)' }} />
          </>
        )}

        <div className="relative z-10 space-y-1.5">
          <h3 className="text-lg sm:text-xl md:text-2xl font-bold font-headline text-white tracking-tight">
            24-Hour Mining Loot &amp; Reward Claim Station
          </h3>
          <p className={`text-xs sm:text-sm ${mutedSlate} font-body`}>
            Auto-accruing BEP-20 SPIKE yield. Claim tokens to route directly via Nodescan V3.
          </p>
        </div>
      </section>

      {renderNexusConnector()}

      {/* ============================================================
          SECTION 2B: REWARD CLAIM & YIELD ACTION BOX
          (Dedicated separate box for available mined reward & claim controls)
         ============================================================ */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-b from-[#081729] via-[#0b1f35] to-[#061220] border-2 p-6 sm:p-8 transition-all space-y-6 ${
          christmasThemeEnabled
            ? CHRISTMAS_SNOW_CARD_CLASS
            : 'border-[#00F0FF]/50 shadow-[0_0_35px_rgba(0,240,255,0.22)] animate-box-glow-cyan'
        }`}
      >
        <ChristmasCardBackdrop enabled={christmasThemeEnabled} index={2} objectPosition="object-[50%_55%]" />
        {/* Ambient Top Glow (hidden in Christmas snow theme) */}
        {!christmasThemeEnabled && (
          <>
            <div className="absolute -top-24 -right-24 w-80 h-80 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(0,240,255,0.16) 0%, transparent 68%)' }} />
            <div className="absolute -bottom-24 -left-24 w-80 h-80 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(212,175,55,0.12) 0%, transparent 68%)' }} />
          </>
        )}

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

      {renderNexusConnector()}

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
