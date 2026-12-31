import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BrowserProvider,
  Contract,
  ZeroAddress,
  formatUnits,
  getAddress,
  parseUnits,
} from 'ethers';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coins,
  Copy,
  Droplets,
  FileSpreadsheet,
  History,
  KeyRound,
  LayoutGrid,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';

// ============================================================================
// CONSTANTS & PROTOCOL CONFIGURATION (SIMULATION + BSC TESTNET READ-ONLY)
// ============================================================================

const CONFIGURED_MASTER_WALLET = '0x013f7A7B724C01f8E127F151a6CF39331FbA7a19';
const OLD_MAINNET_POOL = '0xdB75fAB72e56492CFE870344D115C57047992F3c';
const OLD_MAINNET_TOKEN = '0xc213905ac995bCC943c077b7918c8134094A9267';

const SAMPLE_WALLET_A = '0x000000000000000000000000000000000000a11c';
const SAMPLE_WALLET_B = '0x000000000000000000000000000000000000b0b0';
const SAMPLE_POOL = '0x000000000000000000000000000000000000d3e0';

const WINDOW_MS = 86_400_000; // 24 hours rolling window
const MAX_SUPPLY_UNITS = 50_000_000n * 10n ** 18n;
const STORAGE_KEY = 'spike-v2-simulation-v1';
const BSC_TESTNET_CHAIN_ID = 97n;

const READ_ONLY_RPC_ALLOWLIST = new Set([
  'eth_chainId',
  'net_version',
  'eth_accounts',
  'eth_getCode',
  'eth_call',
  'eth_blockNumber',
  'eth_getLogs',
]);

const SPIKE_V2_READ_ABI = [
  'function name() view returns(string)',
  'function symbol() view returns(string)',
  'function decimals() view returns(uint8)',
  'function totalSupply() view returns(uint256)',
  'function owner() view returns(address)',
  'function defaultBuyLimit() view returns(uint256)',
  'function PURCHASE_WINDOW() view returns(uint256)',
  'function effectiveBuyLimit(address) view returns(uint256)',
  'function purchasedInLast24Hours(address) view returns(uint256)',
  'function remainingBuyLimit(address) view returns(uint256)',
  'function walletOverrides(address) view returns(bool,uint256)',
  'function registeredDexPools(address) view returns(bool)',
];

type SectionId =
  | 'Overview'
  | 'Global settings'
  | 'Wallet limits'
  | 'Batch updates'
  | 'DEX pools'
  | 'Transaction history'
  | 'Security';

type ActionType = 'global' | 'wallet' | 'remove' | 'batch' | 'pool' | 'receipt';

interface ReceiptEntry {
  amount: string;
  at: number;
}

interface HistoryEntry {
  id: string;
  type: ActionType;
  summary: string;
  at: number;
}

interface SimulationState {
  limit: string;
  overrides: Record<string, string>;
  pools: string[];
  receipts: Record<string, ReceiptEntry[]>;
  history: HistoryEntry[];
}

type PendingAction =
  | { type: 'global'; amount: string }
  | { type: 'wallet'; wallet: string; amount: string }
  | { type: 'remove'; wallet: string }
  | { type: 'batch'; input: string }
  | { type: 'pool'; wallet: string }
  | { type: 'receipt'; wallet: string; amount: string }
  | { type: 'reset' };

interface LoadedContractInfo {
  contract: Contract;
  address: string;
  owner: string;
  supply: bigint;
  limit: bigint;
  ownerMatchesConfigured: boolean;
}

interface AllowanceSnapshot {
  address: string;
  cap: bigint;
  used: bigint;
  left: bigint;
  isOverride: boolean;
}

interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

const ACTION_LABELS: Record<ActionType, string> = {
  global: 'Default limit updated',
  wallet: 'Wallet override set',
  remove: 'Wallet override removed',
  batch: 'Batch overrides updated',
  pool: 'Pool registered (simulation)',
  receipt: 'Pool outflow simulated',
};

const NAV_ITEMS: Array<{ id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'Overview', label: 'Overview', icon: LayoutGrid },
  { id: 'Global settings', label: 'Global settings', icon: SlidersHorizontal },
  { id: 'Wallet limits', label: 'Wallet limits', icon: Users },
  { id: 'Batch updates', label: 'Batch updates', icon: FileSpreadsheet },
  { id: 'DEX pools', label: 'DEX pools', icon: Droplets },
  { id: 'Transaction history', label: 'Transaction history', icon: History },
  { id: 'Security', label: 'Security', icon: ShieldCheck },
];

// ============================================================================
// PURE HELPERS & VALIDATION
// ============================================================================

function getInjectedEthereum(): EthereumProvider | undefined {
  return (window as Window & { ethereum?: EthereumProvider }).ethereum;
}

function createInitialState(): SimulationState {
  return {
    limit: '0.016',
    overrides: {
      [getAddress(SAMPLE_WALLET_A)]: '10',
      [getAddress(SAMPLE_WALLET_B)]: '0.1',
    },
    pools: [],
    receipts: {
      [getAddress(SAMPLE_WALLET_A)]: [{ amount: '2', at: Date.now() - 3_600_000 }],
    },
    history: [],
  };
}

function loadSimulationState(): SimulationState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as Partial<SimulationState>;
    if (
      parsed &&
      typeof parsed.limit === 'string' &&
      parsed.overrides &&
      typeof parsed.overrides === 'object' &&
      Array.isArray(parsed.history) &&
      Array.isArray(parsed.pools) &&
      parsed.receipts &&
      typeof parsed.receipts === 'object'
    ) {
      return parsed as SimulationState;
    }
    return createInitialState();
  } catch {
    return createInitialState();
  }
}

function validateAddress(raw: string): string {
  const checksummed = getAddress(raw.trim());
  if (checksummed === ZeroAddress) {
    throw new Error('Enter a nonzero wallet or pool address.');
  }
  return checksummed;
}

function parseSpkAmount(raw: string): bigint {
  const cleaned = String(raw).trim();
  if (!/^\d+(\.\d{1,18})?$/.test(cleaned)) {
    throw new Error('Enter a nonnegative SPK amount with up to 18 decimal places.');
  }
  const units = parseUnits(cleaned, 18);
  if (units > MAX_SUPPLY_UNITS) {
    throw new Error('Amount cannot exceed 50,000,000 SPK.');
  }
  return units;
}

function formatSpk(units: bigint): string {
  const raw = formatUnits(units, 18);
  return raw.includes('.') ? raw.replace(/0+$/, '').replace(/\.$/, '') : raw;
}

function shortenAddress(address?: string): string {
  if (!address) return '—';
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function getEffectiveLimitStr(state: SimulationState, address: string): string {
  const normalized = validateAddress(address);
  return state.overrides[normalized] ?? state.limit;
}

function getUsedInWindow(state: SimulationState, address: string, nowMs: number): bigint {
  const normalized = validateAddress(address);
  const list = state.receipts[normalized] ?? [];
  return list
    .filter((entry) => entry.at > nowMs - WINDOW_MS && entry.at <= nowMs)
    .reduce((sum, entry) => sum + parseSpkAmount(entry.amount), 0n);
}

function getRemainingAllowance(state: SimulationState, address: string, nowMs: number): bigint {
  const remaining = parseSpkAmount(getEffectiveLimitStr(state, address)) - getUsedInWindow(state, address, nowMs);
  return remaining > 0n ? remaining : 0n;
}

function parseBatchCsv(input: string): Array<[string, string]> {
  const lines = input
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (!lines.length || lines.length > 100) {
    throw new Error('Enter 1–100 rows.');
  }
  const seen = new Set<string>();
  return lines.map((line, idx) => {
    const parts = line.split(',').map((item) => item.trim());
    if (parts.length !== 2) {
      throw new Error(`Line ${idx + 1}: expected address, amount.`);
    }
    const address = validateAddress(parts[0]);
    if (seen.has(address)) {
      throw new Error(`Duplicate address on line ${idx + 1}.`);
    }
    seen.add(address);
    return [address, formatSpk(parseSpkAmount(parts[1]))];
  });
}

function applySimulationAction(
  current: SimulationState,
  action: Exclude<PendingAction, { type: 'reset' }>,
  nowMs = Date.now()
): SimulationState {
  const next: SimulationState = {
    limit: current.limit,
    overrides: { ...current.overrides },
    pools: [...current.pools],
    receipts: Object.fromEntries(
      Object.entries(current.receipts).map(([k, v]) => [k, v.map((item) => ({ ...item }))])
    ),
    history: [...current.history],
  };

  let summary = '';

  switch (action.type) {
    case 'global': {
      next.limit = formatSpk(parseSpkAmount(action.amount));
      summary = `${current.limit} → ${next.limit} SPK`;
      break;
    }
    case 'wallet': {
      const address = validateAddress(action.wallet);
      next.overrides[address] = formatSpk(parseSpkAmount(action.amount));
      summary = `${shortenAddress(address)} · ${next.overrides[address]} SPK`;
      break;
    }
    case 'remove': {
      const address = validateAddress(action.wallet);
      if (!(address in next.overrides)) {
        throw new Error('No custom override exists.');
      }
      delete next.overrides[address];
      summary = `${shortenAddress(address)} · default restored`;
      break;
    }
    case 'batch': {
      const rows = parseBatchCsv(action.input);
      for (const [address, formattedAmount] of rows) {
        next.overrides[address] = formattedAmount;
      }
      summary = `${rows.length} wallet override${rows.length === 1 ? '' : 's'} updated`;
      break;
    }
    case 'pool': {
      const address = validateAddress(action.wallet);
      const isBlockedOld = [OLD_MAINNET_POOL, OLD_MAINNET_TOKEN].some(
        (blocked) => blocked.toLowerCase() === address.toLowerCase()
      );
      if (isBlockedOld) {
        throw new Error('Old mainnet addresses cannot be registered in this prototype.');
      }
      if (next.pools.includes(address)) {
        throw new Error('Pool already registered.');
      }
      next.pools.push(address);
      summary = `${shortenAddress(address)} · simulated V3 pool`;
      break;
    }
    case 'receipt': {
      const address = validateAddress(action.wallet);
      const amountUnits = parseSpkAmount(action.amount);
      const remaining = getRemainingAllowance(current, address, nowMs);
      if (amountUnits <= 0n || amountUnits > remaining) {
        throw new Error('Amount exceeds remaining allowance or is zero.');
      }
      if (!next.receipts[address]) {
        next.receipts[address] = [];
      }
      next.receipts[address].push({ amount: formatSpk(amountUnits), at: nowMs });
      summary = `${shortenAddress(address)} · ${formatSpk(amountUnits)} SPK`;
      break;
    }
    default:
      throw new Error('Invalid action.');
  }

  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;

  next.history.unshift({
    id,
    type: action.type,
    summary,
    at: nowMs,
  });

  return next;
}

async function ensureBscTestnet(ethereum: EthereumProvider): Promise<void> {
  const chainIdHex = (await ethereum.request({ method: 'eth_chainId' })) as string;
  if (BigInt(chainIdHex) !== BSC_TESTNET_CHAIN_ID) {
    throw new Error('Wrong network. Select BSC Testnet (97) in your wallet. Mainnet is blocked.');
  }
}

async function connectReadOnlyTestnetWallet(ethereum?: EthereumProvider): Promise<string> {
  if (!ethereum) {
    throw new Error('No injected wallet found. Open the app in a wallet-enabled browser.');
  }
  await ensureBscTestnet(ethereum);
  const accounts = (await ethereum.request({ method: 'eth_requestAccounts' })) as string[];
  await ensureBscTestnet(ethereum);
  if (!accounts?.length) {
    throw new Error('No wallet account approved.');
  }
  return validateAddress(accounts[0]);
}

async function loadReadOnlyTestnetContract(
  ethereum: EthereumProvider,
  rawAddress: string
): Promise<LoadedContractInfo> {
  await ensureBscTestnet(ethereum);
  const address = validateAddress(rawAddress);
  const isBlockedOld = [OLD_MAINNET_TOKEN, OLD_MAINNET_POOL].some(
    (blocked) => blocked.toLowerCase() === address.toLowerCase()
  );
  if (isBlockedOld) {
    throw new Error('Use a newly deployed testnet contract, not the old mainnet address.');
  }

  const safeWrappedEthereum = {
    request: async (args: { method: string; params?: unknown[] }) => {
      if (!READ_ONLY_RPC_ALLOWLIST.has(args.method)) {
        throw new Error('Read-only prototype: wallet method blocked.');
      }
      if (!['eth_chainId', 'net_version'].includes(args.method)) {
        await ensureBscTestnet(ethereum);
      }
      return ethereum.request(args);
    },
  };

  const provider = new BrowserProvider(safeWrappedEthereum);
  const bytecode = await provider.getCode(address);
  if (bytecode === '0x') {
    throw new Error('No contract bytecode at this address on testnet.');
  }

  const contract = new Contract(address, SPIKE_V2_READ_ABI, provider);
  const [name, symbol, decimals, supply, owner, limit, purchaseWindow] = (await Promise.all([
    contract.name(),
    contract.symbol(),
    contract.decimals(),
    contract.totalSupply(),
    contract.owner(),
    contract.defaultBuyLimit(),
    contract.PURCHASE_WINDOW(),
  ])) as [string, string, bigint, bigint, string, bigint, bigint];

  await ensureBscTestnet(ethereum);

  if (name !== 'SPIKE' || symbol !== 'SPK' || decimals !== 18n || purchaseWindow !== 86400n) {
    throw new Error('Contract metadata does not match the expected prototype.');
  }

  return {
    contract,
    address,
    owner,
    supply,
    limit,
    ownerMatchesConfigured: owner.toLowerCase() === CONFIGURED_MASTER_WALLET.toLowerCase(),
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

interface SpikeV2ControlPanelViewProps {
  liveMasterWallet?: string;
  onNotify?: (title: string, message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}

export const SpikeV2ControlPanelView: React.FC<SpikeV2ControlPanelViewProps> = ({
  liveMasterWallet,
  onNotify,
}) => {
  const [simState, setSimState] = useState<SimulationState>(loadSimulationState);
  const [activeSection, setActiveSection] = useState<SectionId>('Overview');
  const [mode, setMode] = useState<'demo' | 'testnet'>('demo');
  const [connectedWallet, setConnectedWallet] = useState('');
  const [contractInput, setContractInput] = useState('');
  const [loadedContract, setLoadedContract] = useState<LoadedContractInfo | null>(null);
  const [testnetAllowance, setTestnetAllowance] = useState<AllowanceSnapshot | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Form states
  const [globalLimitInput, setGlobalLimitInput] = useState(simState.limit);
  const [overrideWalletInput, setOverrideWalletInput] = useState('');
  const [overrideAmountInput, setOverrideAmountInput] = useState('10');
  const [checkWalletInput, setCheckWalletInput] = useState(SAMPLE_WALLET_A);
  const [outflowAmountInput, setOutflowAmountInput] = useState('0.005');
  const [batchCsvInput, setBatchCsvInput] = useState('');
  const [poolAddressInput, setPoolAddressInput] = useState('');
  const [walletSearchQuery, setWalletSearchQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | ActionType>('all');

  const isDemo = mode === 'demo';

  // Persist simulation state locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(simState));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [simState]);

  // 1-second live tick for rolling 24-hour window expiry
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Listen for wallet account / chain changes
  useEffect(() => {
    const ethereum = getInjectedEthereum();
    if (!ethereum?.on) return;
    const handleWalletChange = () => {
      setConnectedWallet('');
      setLoadedContract(null);
      setTestnetAllowance(null);
      setNotice({
        error: true,
        text: 'Wallet account or network changed. Reconnect on BSC Testnet.',
      });
    };
    ethereum.on('chainChanged', handleWalletChange);
    ethereum.on('accountsChanged', handleWalletChange);
    return () => {
      ethereum.removeListener?.('chainChanged', handleWalletChange);
      ethereum.removeListener?.('accountsChanged', handleWalletChange);
    };
  }, []);

  // Escape key closes confirmation modal
  useEffect(() => {
    if (!pendingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingAction(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingAction]);

  const showNotice = useCallback(
    (text: string, error = false) => {
      setNotice({ text, error });
      onNotify?.(error ? 'Spike V2 CP' : 'Spike V2 CP', text, error ? 'error' : 'info');
    },
    [onNotify]
  );

  const stageSimulationAction = useCallback(
    (action: Exclude<PendingAction, { type: 'reset' }>) => {
      try {
        applySimulationAction(simState, action, Date.now());
        setPendingAction(action);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Invalid simulation input.';
        showNotice(message, true);
      }
    },
    [simState, showNotice]
  );

  const confirmPendingAction = useCallback(() => {
    if (!pendingAction) return;
    if (pendingAction.type === 'reset') {
      const fresh = createInitialState();
      setSimState(fresh);
      setGlobalLimitInput(fresh.limit);
      setPendingAction(null);
      setNowMs(Date.now());
      showNotice('Simulation reset.');
      return;
    }
    if (!isDemo) {
      setPendingAction(null);
      return;
    }
    try {
      const next = applySimulationAction(simState, pendingAction, Date.now());
      setSimState(next);
      setPendingAction(null);
      setNowMs(Date.now());
      showNotice('Simulation saved. No blockchain transaction was sent.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to apply simulation update.';
      setPendingAction(null);
      showNotice(message, true);
    }
  }, [pendingAction, isDemo, simState, showNotice]);

  const handleModeSwitch = (nextMode: 'demo' | 'testnet') => {
    if (nextMode === mode || isBusy) return;
    setMode(nextMode);
    setPendingAction(null);
    setLoadedContract(null);
    setTestnetAllowance(null);
    setConnectedWallet('');
    setNotice(null);
  };

  const handleConnectWallet = async () => {
    setIsBusy(true);
    setLoadedContract(null);
    try {
      const account = await connectReadOnlyTestnetWallet(getInjectedEthereum());
      setConnectedWallet(account);
      showNotice('Testnet wallet connected. Read-only access; no signing.');
    } catch (err) {
      setConnectedWallet('');
      showNotice(err instanceof Error ? err.message : 'Wallet connection failed.', true);
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoadContract = async () => {
    if (!connectedWallet) {
      showNotice('Connect a BSC Testnet wallet first.', true);
      return;
    }
    const ethereum = getInjectedEthereum();
    if (!ethereum) {
      showNotice('No injected wallet found.', true);
      return;
    }
    setIsBusy(true);
    setLoadedContract(null);
    setTestnetAllowance(null);
    try {
      const info = await loadReadOnlyTestnetContract(ethereum, contractInput);
      setLoadedContract(info);
      showNotice('Testnet contract loaded. Read-only.');
    } catch (err) {
      const message =
        (err as { shortMessage?: string; message?: string })?.shortMessage ||
        (err instanceof Error ? err.message : 'Failed to read contract.');
      showNotice(message, true);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReadTestnetAllowance = async () => {
    if (!loadedContract) return;
    const ethereum = getInjectedEthereum();
    if (!ethereum) return;
    setIsBusy(true);
    try {
      await ensureBscTestnet(ethereum);
      const addr = validateAddress(checkWalletInput);
      const [cap, used, left, overrideTuple] = (await Promise.all([
        loadedContract.contract.effectiveBuyLimit(addr),
        loadedContract.contract.purchasedInLast24Hours(addr),
        loadedContract.contract.remainingBuyLimit(addr),
        loadedContract.contract.walletOverrides(addr),
      ])) as [bigint, bigint, bigint, [boolean, bigint]];
      await ensureBscTestnet(ethereum);
      setTestnetAllowance({
        address: addr,
        cap,
        used,
        left,
        isOverride: Boolean(overrideTuple[0]),
      });
      showNotice('Testnet allowance read.');
    } catch (err) {
      setTestnetAllowance(null);
      const message =
        (err as { shortMessage?: string; message?: string })?.shortMessage ||
        (err instanceof Error ? err.message : 'Failed to read wallet allowance.');
      showNotice(message, true);
    } finally {
      setIsBusy(false);
    }
  };

  const handleCheckPoolRegistration = async () => {
    if (!loadedContract) return;
    const ethereum = getInjectedEthereum();
    if (!ethereum) return;
    setIsBusy(true);
    try {
      await ensureBscTestnet(ethereum);
      const addr = validateAddress(poolAddressInput);
      const registered = (await loadedContract.contract.registeredDexPools(addr)) as boolean;
      await ensureBscTestnet(ethereum);
      showNotice(
        registered
          ? 'Pool is registered on the testnet contract.'
          : 'Pool is not registered on the testnet contract.'
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Pool lookup failed.', true);
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showNotice('Copied address.');
    } catch {
      showNotice('Clipboard unavailable. Select and copy the address manually.', true);
    }
  };

  // Derived allowance snapshot in demo mode
  const demoAllowance = useMemo<AllowanceSnapshot | null>(() => {
    try {
      const addr = validateAddress(checkWalletInput);
      return {
        address: addr,
        cap: parseSpkAmount(getEffectiveLimitStr(simState, addr)),
        used: getUsedInWindow(simState, addr, nowMs),
        left: getRemainingAllowance(simState, addr, nowMs),
        isOverride: addr in simState.overrides,
      };
    } catch {
      return null;
    }
  }, [checkWalletInput, simState, nowMs]);

  const activeAllowance = isDemo ? demoAllowance : testnetAllowance;
  const activeGlobalLimitLabel = isDemo
    ? simState.limit
    : loadedContract
    ? formatSpk(loadedContract.limit)
    : '—';

  const filteredOverrides = useMemo(
    () =>
      Object.entries(simState.overrides).filter(([addr]) =>
        addr.toLowerCase().includes(walletSearchQuery.trim().toLowerCase())
      ),
    [simState.overrides, walletSearchQuery]
  );

  const filteredHistory = useMemo(
    () =>
      simState.history.filter((entry) => historyFilter === 'all' || entry.type === historyFilter),
    [simState.history, historyFilter]
  );

  const batchPreviewRows = useMemo(() => {
    if (pendingAction?.type !== 'batch') return [];
    try {
      return parseBatchCsv(pendingAction.input);
    } catch {
      return [];
    }
  }, [pendingAction]);

  const allowanceUsedPct = useMemo(() => {
    if (!activeAllowance) return 0;
    if (activeAllowance.cap === 0n) return activeAllowance.used > 0n ? 100 : 0;
    return Math.min(100, Number((activeAllowance.used * 10_000n) / activeAllowance.cap) / 100);
  }, [activeAllowance]);

  const showLiveMasterNote =
    Boolean(liveMasterWallet) &&
    liveMasterWallet!.toLowerCase() !== CONFIGURED_MASTER_WALLET.toLowerCase();

  // Reusable Panel JSX Blocks
  const globalSettingsPanel = (
    <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-5">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-white">
          <SlidersHorizontal className="w-4 h-4 text-[#00F0FF] shrink-0" />
          <h3 className="font-headline text-base font-bold">Global buying limit</h3>
        </div>
        <p className="text-xs text-[#94a3b8]">
          Common allowance for wallets without a custom override.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <label className="flex-1 min-w-0 space-y-1.5">
          <span className="text-xs font-medium text-[#c6c6cc]">New rolling 24-hour limit</span>
          <div className="relative flex items-center">
            <input
              aria-label="Global limit"
              value={globalLimitInput}
              onChange={(e) => setGlobalLimitInput(e.target.value)}
              disabled={!isDemo}
              className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] pl-3.5 pr-12 py-2 text-sm font-mono tabular-nums text-white placeholder-[#56697e] focus:outline-none focus:border-[#00F0FF] disabled:opacity-45"
            />
            <span className="absolute right-3.5 text-xs font-mono text-[#7c90a6] pointer-events-none">
              SPK
            </span>
          </div>
        </label>
        <button
          type="button"
          disabled={!isDemo}
          onClick={() => stageSimulationAction({ type: 'global', amount: globalLimitInput })}
          className="min-h-[42px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 cursor-pointer"
        >
          <span>Review update</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <p className="text-xs text-[#94a3b8] font-mono tabular-nums">
        Current: <span className="text-white font-semibold">{activeGlobalLimitLabel} SPK</span>
        {' · '}Usage is preserved when a limit changes.
      </p>

      <div className="pt-4 border-t border-[#1c2b3b] space-y-3">
        <h4 className="text-xs font-headline font-bold uppercase tracking-wider text-[#c6c6cc]">
          Limit policy
        </h4>
        <div className="space-y-2.5 text-xs">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 text-[#00F0FF] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-white">Rolling time window</p>
              <p className="text-[#94a3b8] leading-relaxed">
                Each counted receipt expires independently after 24 hours.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Users className="w-4 h-4 text-[#00F0FF] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-white">Custom limits take priority</p>
              <p className="text-[#94a3b8] leading-relaxed">
                Wallet overrides replace the common allowance.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Droplets className="w-4 h-4 text-[#00F0FF] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-white">Registered pool outflow</p>
              <p className="text-[#94a3b8] leading-relaxed">
                Demo models pool receipts, not guaranteed swap detection.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );

  const walletAllowancePanel = (
    <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-white">
          <Search className="w-4 h-4 text-[#00F0FF] shrink-0" />
          <h3 className="font-headline text-base font-bold">Wallet allowance</h3>
        </div>
        <p className="text-xs text-[#94a3b8]">
          Check usage within the previous rolling 24 hours.
        </p>
      </div>

      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-[#c6c6cc]">Wallet address</span>
        <input
          value={checkWalletInput}
          onChange={(e) => {
            setCheckWalletInput(e.target.value);
            setTestnetAllowance(null);
          }}
          placeholder="0x…"
          className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3.5 py-2 text-xs font-mono text-white placeholder-[#56697e] focus:outline-none focus:border-[#00F0FF]"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!isDemo}
          onClick={() => {
            setCheckWalletInput(SAMPLE_WALLET_A);
            setTestnetAllowance(null);
          }}
          className="min-h-[40px] px-3.5 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#1c2b3b] text-xs font-semibold text-[#d4e4fa] whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
        >
          Sample wallet
        </button>
        {!isDemo && (
          <button
            type="button"
            disabled={!loadedContract || isBusy}
            onClick={handleReadTestnetAllowance}
            className="min-h-[40px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
          >
            Read allowance
          </button>
        )}
      </div>

      {activeAllowance && (
        <div className="rounded-xl bg-[#081422] border border-[#1c2b3b] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#7c90a6] font-mono">
                Remaining allowance
              </p>
              <p className="text-2xl font-mono font-bold tabular-nums text-[#00F0FF] mt-0.5">
                {formatSpk(activeAllowance.left)}{' '}
                <span className="text-xs font-medium text-[#7df4ff]">SPK</span>
              </p>
            </div>
            <span className="text-[11px] font-mono text-[#c6c6cc] whitespace-nowrap shrink-0">
              {activeAllowance.isOverride ? 'Custom override' : 'Common limit'}
            </span>
          </div>

          <div className="h-2 rounded-full bg-[#1c2b3b] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#008e99] to-[#00F0FF] transition-all duration-300"
              style={{ width: `${allowanceUsedPct}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#94a3b8]">
            <span>{formatSpk(activeAllowance.used)} SPK used</span>
            <span>{formatSpk(activeAllowance.cap)} SPK limit</span>
          </div>
        </div>
      )}

      {isDemo && (
        <div className="pt-2 flex flex-col sm:flex-row sm:items-end gap-3">
          <label className="flex-1 min-w-0 space-y-1.5">
            <span className="text-xs font-medium text-[#c6c6cc]">Simulated pool outflow (SPK)</span>
            <input
              value={outflowAmountInput}
              onChange={(e) => setOutflowAmountInput(e.target.value)}
              className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3.5 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-[#00F0FF]"
            />
          </label>
          <button
            type="button"
            onClick={() =>
              stageSimulationAction({
                type: 'receipt',
                wallet: checkWalletInput,
                amount: outflowAmountInput,
              })
            }
            className="min-h-[42px] px-4 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#00F0FF]/35 text-xs font-semibold text-[#00F0FF] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            Simulate receipt
          </button>
        </div>
      )}
    </section>
  );

  const individualLimitsPanel = (
    <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-5">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-white">
          <Users className="w-4 h-4 text-[#00F0FF] shrink-0" />
          <h3 className="font-headline text-base font-bold">Individual wallet limits</h3>
        </div>
        <p className="text-xs text-[#94a3b8]">
          Set a transparent override, including zero, without resetting prior usage.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(120px,1fr)_auto] gap-3 items-end">
        <label className="space-y-1.5 min-w-0">
          <span className="text-xs font-medium text-[#c6c6cc]">Wallet address</span>
          <input
            value={overrideWalletInput}
            onChange={(e) => setOverrideWalletInput(e.target.value)}
            placeholder="0x…"
            disabled={!isDemo}
            className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3.5 py-2 text-xs font-mono text-white placeholder-[#56697e] focus:outline-none focus:border-[#00F0FF] disabled:opacity-45"
          />
        </label>
        <label className="space-y-1.5 min-w-0">
          <span className="text-xs font-medium text-[#c6c6cc]">Daily cap (SPK)</span>
          <input
            value={overrideAmountInput}
            onChange={(e) => setOverrideAmountInput(e.target.value)}
            disabled={!isDemo}
            className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3.5 py-2 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-[#00F0FF] disabled:opacity-45"
          />
        </label>
        <button
          type="button"
          disabled={!isDemo}
          onClick={() =>
            stageSimulationAction({
              type: 'wallet',
              wallet: overrideWalletInput,
              amount: overrideAmountInput,
            })
          }
          className="min-h-[42px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Set override</span>
        </button>
      </div>

      {isDemo ? (
        <div className="space-y-3 pt-2 border-t border-[#1c2b3b]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <h4 className="text-xs font-headline font-bold text-white">
              Configured wallets{' '}
              <span className="font-mono text-[#00F0FF] ml-1 tabular-nums">
                {filteredOverrides.length}
              </span>
            </h4>
            <div className="flex items-center gap-2 rounded-xl bg-[#081422] border border-[#1c2b3b] px-3 h-10 sm:w-56">
              <Search className="w-3.5 h-3.5 text-[#7c90a6] shrink-0" />
              <input
                value={walletSearchQuery}
                onChange={(e) => setWalletSearchQuery(e.target.value)}
                placeholder="Find address"
                className="w-full bg-transparent text-xs font-mono text-white placeholder-[#56697e] focus:outline-none"
              />
            </div>
          </div>

          {filteredOverrides.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <Users className="w-6 h-6 text-[#56697e] mx-auto" />
              <p className="text-xs font-semibold text-[#d4e4fa]">No matching overrides</p>
              <p className="text-[11px] text-[#7c90a6]">
                {walletSearchQuery
                  ? 'Clear your search filter to view configured wallets.'
                  : 'Add an individual override above to customize a wallet limit.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse whitespace-nowrap text-xs">
                <thead>
                  <tr className="border-b border-[#1c2b3b] text-[11px] font-mono uppercase tracking-wider text-[#7c90a6]">
                    <th className="py-2.5 pr-4 font-medium">Wallet</th>
                    <th className="py-2.5 px-3 font-medium text-right">24h limit</th>
                    <th className="py-2.5 px-3 font-medium text-right">Remaining</th>
                    <th className="py-2.5 pl-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1c2b3b]/70">
                  {filteredOverrides.map(([address, capStr]) => {
                    let remStr = '—';
                    try {
                      remStr = formatSpk(getRemainingAllowance(simState, address, nowMs));
                    } catch {
                      remStr = '—';
                    }
                    return (
                      <tr
                        key={address}
                        className="hover:bg-[#122130]/70 transition-colors h-[44px]"
                      >
                        <td className="py-2.5 pr-4">
                          <button
                            type="button"
                            title={address}
                            onClick={() => {
                              setCheckWalletInput(address);
                              setActiveSection('Wallet limits');
                            }}
                            className="font-mono text-[#7df4ff] hover:text-[#00F0FF] cursor-pointer text-left"
                          >
                            {shortenAddress(address)}
                          </button>
                          <div className="text-[10px] text-[#7c90a6]">Simulated</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-white text-right">
                          {capStr} SPK
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[#d4e4fa] text-right">
                          {remStr} SPK
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopy(address)}
                              aria-label={`Copy ${address}`}
                              className="p-2 rounded-lg bg-[#122130] hover:bg-[#1c2b3b] text-[#94a3b8] hover:text-white transition-colors cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                stageSimulationAction({ type: 'remove', wallet: address })
                              }
                              aria-label={`Remove override for ${address}`}
                              className="p-2 rounded-lg bg-[#122130] hover:bg-rose-500/20 text-[#94a3b8] hover:text-rose-300 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="pt-3 border-t border-[#1c2b3b] text-xs text-[#94a3b8]">
          On-chain wallet overrides are not enumerable on the testnet contract. Use{' '}
          <button
            type="button"
            onClick={() => setActiveSection('Wallet limits')}
            className="text-[#00F0FF] underline underline-offset-2 cursor-pointer"
          >
            Wallet allowance
          </button>{' '}
          to inspect a specific address.
        </div>
      )}
    </section>
  );

  const historyPanel = (
    <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-white">
            <History className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <h3 className="font-headline text-base font-bold">Transaction history</h3>
          </div>
          <p className="text-xs text-[#94a3b8]">
            Local simulation events, not blockchain transactions.
          </p>
        </div>
        <select
          value={historyFilter}
          onChange={(e) => setHistoryFilter(e.target.value as 'all' | ActionType)}
          aria-label="Filter simulation activity"
          className="min-h-[40px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3 py-1.5 text-xs text-[#d4e4fa] focus:outline-none focus:border-[#00F0FF] shrink-0"
        >
          <option value="all">All actions</option>
          {(Object.entries(ACTION_LABELS) as Array<[ActionType, string]>).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {isDemo && filteredHistory.length > 0 ? (
        <div className="divide-y divide-[#1c2b3b]/70">
          {filteredHistory.map((entry) => (
            <div
              key={entry.id}
              className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#00F0FF]/10 border border-[#00F0FF]/20 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4 text-[#00F0FF]" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">
                    {ACTION_LABELS[entry.type]}
                  </p>
                  <p className="text-[11px] font-mono text-[#94a3b8] truncate">{entry.summary}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 sm:gap-3 pl-11 sm:pl-0 text-[11px] font-mono text-[#7c90a6] shrink-0">
                <time className="tabular-nums">{formatTimestamp(entry.at)}</time>
                <span aria-hidden="true">·</span>
                <span className="text-[#00F0FF]">Simulated</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="py-10 text-center space-y-2 border-t border-[#1c2b3b]">
          <History className="w-6 h-6 text-[#56697e] mx-auto" />
          <p className="text-xs font-semibold text-[#d4e4fa]">
            {isDemo ? 'No simulation events yet' : 'Live transaction history is not loaded'}
          </p>
          <p className="text-[11px] text-[#7c90a6]">
            {isDemo
              ? 'Confirmed updates appear here.'
              : 'This prototype does not query historical blockchain logs.'}
          </p>
        </div>
      )}
    </section>
  );

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className="rounded-2xl bg-[#071320] border border-[#1c2b3b] overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)] min-h-[680px]">
        {/* Left Navigation Sidebar */}
        <aside className="bg-[#0a1726] border-b lg:border-b-0 lg:border-r border-[#1c2b3b] p-4 flex flex-col gap-5">
          <div className="flex items-center gap-3 px-1">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#00F0FF] to-[#008e99] text-[#051424] flex items-center justify-center shrink-0">
              <Coins className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-headline text-lg font-extrabold tracking-wide text-white leading-none">
                SPIKE <span className="text-[#00F0FF] text-sm font-bold">V2</span>
              </div>
              <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-[#7c90a6] mt-1">
                Control Panel
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <p className="hidden lg:block px-2.5 pb-1.5 text-[10px] font-mono uppercase tracking-[0.16em] text-[#5c728a]">
              Navigation
            </p>
            <nav
              aria-label="Spike V2 Control Panel sections"
              className="flex lg:grid gap-1 overflow-x-auto pb-1 lg:pb-0 scrollbar-none"
            >
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const isActive = activeSection === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveSection(id)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#00F0FF]/12 text-[#00F0FF] border border-[#00F0FF]/30'
                        : 'text-[#94a3b8] hover:text-white hover:bg-[#122130] border border-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                    {isActive && (
                      <ChevronRight className="w-3.5 h-3.5 ml-auto hidden lg:block shrink-0" />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="hidden lg:block mt-auto pt-4 border-t border-[#1c2b3b] px-2 space-y-1">
            <div className="flex items-center gap-2 text-xs text-[#d4e4fa] font-medium">
              <span
                className={`w-2 h-2 rounded-full ${isDemo ? 'bg-emerald-400' : 'bg-[#00F0FF]'}`}
              />
              <span>{isDemo ? 'Simulation Active' : 'BSC Testnet (97)'}</span>
            </div>
            <p className="text-[11px] font-mono text-[#7c90a6] pl-4">
              {isDemo ? 'Local browser state' : 'Read-only RPC allowlist'}
            </p>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <div className="flex flex-col min-w-0">
          {/* Top Bar */}
          <header className="px-5 py-3.5 bg-[#0a1726]/70 border-b border-[#1c2b3b] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-[#7c90a6] hidden sm:inline">Spike Admin</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#56697e] hidden sm:inline shrink-0" />
              <span className="text-[#7c90a6] hidden sm:inline">Spike V2 CP</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#56697e] hidden sm:inline shrink-0" />
              <strong className="text-white font-headline font-semibold truncate">
                {activeSection}
              </strong>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {/* Mode Toggle */}
              <div
                className="inline-flex items-center rounded-xl bg-[#081422] border border-[#1c2b3b] p-0.5"
                role="group"
                aria-label="Control panel mode"
              >
                <button
                  type="button"
                  onClick={() => handleModeSwitch('demo')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isDemo
                      ? 'bg-[#1c2b3b] text-[#00F0FF]'
                      : 'text-[#94a3b8] hover:text-white'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${isDemo ? 'bg-emerald-400' : 'bg-[#56697e]'}`}
                  />
                  <span>Demo</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('testnet')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    !isDemo
                      ? 'bg-[#1c2b3b] text-[#D4AF37]'
                      : 'text-[#94a3b8] hover:text-white'
                  }`}
                >
                  <span>Testnet</span>
                </button>
              </div>

              {!isDemo && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleConnectWallet}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#00F0FF]/35 text-xs font-mono text-[#d4e4fa] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer transition-colors"
                >
                  <Wallet className="w-3.5 h-3.5 text-[#00F0FF]" />
                  <span>
                    {connectedWallet ? shortenAddress(connectedWallet) : 'Connect Testnet'}
                  </span>
                </button>
              )}
            </div>
          </header>

          {/* Scrollable Body */}
          <div className="p-5 sm:p-6 space-y-5 flex-1">
            {/* Section Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#00F0FF] mb-1.5">
                  Token V2 Governance Prototype
                </p>
                <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                  {activeSection}
                </h2>
                <p className="text-xs sm:text-sm text-[#94a3b8] mt-1">
                  {isDemo
                    ? 'Simulate rolling 24-hour buy limits, wallet overrides, and V3 pool registrations locally.'
                    : 'Inspect a deployed BSC Testnet (Chain ID 97) SPIKE V2 contract in read-only mode.'}
                </p>
              </div>
              <div className="text-[11px] font-mono flex items-center gap-1.5 text-[#c6c6cc] whitespace-nowrap shrink-0">
                <span
                  className={`w-2 h-2 rounded-full ${isDemo ? 'bg-emerald-400' : 'bg-[#D4AF37]'}`}
                />
                <span>{isDemo ? 'SIMULATION MODE' : 'TESTNET · READ-ONLY'}</span>
              </div>
            </div>

            {/* Gold Safety Banner */}
            <div className="rounded-xl bg-[#D4AF37]/8 border border-[#D4AF37]/30 px-4 py-3 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <p className="font-semibold text-[#ffe088]">
                  {isDemo
                    ? 'Simulation mode — no real blockchain transactions or wallet signatures occur.'
                    : 'Read-only BSC Testnet mode (Chain ID 97) — mainnet and state-changing methods are blocked.'}
                </p>
                <p className="text-[#c6c6cc] mt-0.5">
                  Old mainnet token ({shortenAddress(OLD_MAINNET_TOKEN)}) and V3 pool (
                  {shortenAddress(OLD_MAINNET_POOL)}) are blocked for safety.
                </p>
              </div>
            </div>

            {/* Inline Status / Error Feedback */}
            {notice && (
              <div
                role="status"
                className={`rounded-xl px-4 py-2.5 border flex items-center gap-2.5 text-xs ${
                  notice.error
                    ? 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                }`}
              >
                {notice.error ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                )}
                <span className="flex-1 min-w-0">{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  aria-label="Dismiss message"
                  className="p-1 text-current opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Testnet Contract Loader Card */}
            {!isDemo && (
              <section className="rounded-2xl bg-[#0d1d2c] border border-[#00F0FF]/25 p-5 space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-white">
                    <Wallet className="w-4 h-4 text-[#00F0FF] shrink-0" />
                    <h3 className="font-headline text-base font-bold">Load BSC Testnet contract</h3>
                  </div>
                  <p className="text-xs text-[#94a3b8]">
                    Connect your wallet on BSC Testnet (97) and enter a deployed SPIKE V2 testnet
                    address.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                  <label className="flex-1 min-w-0 space-y-1.5">
                    <span className="text-xs font-medium text-[#c6c6cc]">
                      Deployed contract address
                    </span>
                    <input
                      value={contractInput}
                      onChange={(e) => {
                        setContractInput(e.target.value);
                        setLoadedContract(null);
                        setTestnetAllowance(null);
                      }}
                      placeholder="0x…"
                      className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3.5 py-2 text-xs font-mono text-white placeholder-[#56697e] focus:outline-none focus:border-[#00F0FF]"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={isBusy || !connectedWallet}
                    onClick={handleLoadContract}
                    className="min-h-[42px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    {isBusy ? 'Reading…' : 'Load contract'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-[#94a3b8]">
                  <span>
                    {connectedWallet ? `Connected: ${shortenAddress(connectedWallet)}` : 'Wallet not connected'}
                  </span>
                  {loadedContract && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="break-all">Contract owner: {shortenAddress(loadedContract.owner)}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          loadedContract.ownerMatchesConfigured
                            ? 'text-emerald-400'
                            : 'text-[#D4AF37]'
                        }
                      >
                        {loadedContract.ownerMatchesConfigured
                          ? 'Owner matches configured master'
                          : 'Owner differs from configured master'}
                      </span>
                    </>
                  )}
                </div>
              </section>
            )}

            {/* OVERVIEW */}
            {activeSection === 'Overview' && (
              <div className="space-y-5">
                {/* 4 KPI Stat Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                  <div className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#94a3b8]">
                      <span>Initial / live supply</span>
                      <Coins className="w-4 h-4 text-[#00F0FF] shrink-0" />
                    </div>
                    <p className="font-mono text-xl sm:text-2xl font-bold tabular-nums text-white break-words">
                      {isDemo ? '50,000,000' : loadedContract ? formatSpk(loadedContract.supply) : '—'}
                    </p>
                    <p className="text-[11px] font-mono text-[#7c90a6]">
                      {isDemo ? 'SPK · initial configured supply' : 'SPK · current on-chain total'}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#94a3b8]">
                      <span>Common daily cap</span>
                      <Clock className="w-4 h-4 text-[#00F0FF] shrink-0" />
                    </div>
                    <p className="font-mono text-xl sm:text-2xl font-bold tabular-nums text-white break-words">
                      {activeGlobalLimitLabel} SPK
                    </p>
                    <p className="text-[11px] font-mono text-[#7c90a6]">Rolling 24-hour window</p>
                  </div>

                  <div className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#94a3b8]">
                      <span>Wallet overrides</span>
                      <Users className="w-4 h-4 text-[#00F0FF] shrink-0" />
                    </div>
                    <p className="font-mono text-xl sm:text-2xl font-bold tabular-nums text-white">
                      {isDemo ? Object.keys(simState.overrides).length : '—'}
                    </p>
                    <p className="text-[11px] font-mono text-[#7c90a6]">
                      {isDemo ? 'Local simulation records' : 'Not enumerated on-chain'}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#94a3b8]">
                      <span>Registered pools</span>
                      <Droplets className="w-4 h-4 text-[#00F0FF] shrink-0" />
                    </div>
                    <p className="font-mono text-xl sm:text-2xl font-bold tabular-nums text-white">
                      {isDemo ? simState.pools.length : '—'}
                    </p>
                    <p className="text-[11px] font-mono text-[#7c90a6]">
                      {isDemo ? 'Simulated registrations' : 'Not enumerated on-chain'}
                    </p>
                  </div>
                </div>

                {/* Configured Master Wallet Card */}
                <section className="rounded-2xl bg-[#0d1d2c] border border-[#D4AF37]/30 p-4 sm:p-5 flex items-center gap-4">
                  <div className="w-11 h-11 rounded-xl bg-[#D4AF37]/12 border border-[#D4AF37]/30 flex items-center justify-center shrink-0">
                    <KeyRound className="w-5 h-5 text-[#D4AF37]" />
                  </div>
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF37]">
                      Configured V2 master wallet
                    </p>
                    <p className="font-mono text-xs sm:text-sm font-semibold text-white break-all">
                      {CONFIGURED_MASTER_WALLET}
                    </p>
                    <p className="text-[11px] text-[#94a3b8]">
                      {isDemo
                        ? 'Simulation controls enabled · not a wallet authentication claim'
                        : connectedWallet
                        ? `Connected account ${
                            connectedWallet.toLowerCase() === CONFIGURED_MASTER_WALLET.toLowerCase()
                              ? 'matches'
                              : 'differs from'
                          } configured master`
                        : 'Connect wallet to compare ownership'}
                    </p>
                    {showLiveMasterNote && (
                      <p className="text-[11px] font-mono text-[#7c90a6] pt-0.5 break-all">
                        Current V1 app master: {liveMasterWallet}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(CONFIGURED_MASTER_WALLET)}
                    aria-label="Copy configured V2 master wallet"
                    className="p-2.5 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#1c2b3b] text-[#d4e4fa] shrink-0 cursor-pointer transition-colors"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </section>

                {/* Two-Column Action Grid */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                  {globalSettingsPanel}
                  {walletAllowancePanel}
                </div>

                {individualLimitsPanel}
                {historyPanel}
              </div>
            )}

            {/* GLOBAL SETTINGS */}
            {activeSection === 'Global settings' && globalSettingsPanel}

            {/* WALLET LIMITS */}
            {activeSection === 'Wallet limits' && (
              <div className="space-y-5">
                {individualLimitsPanel}
                {walletAllowancePanel}
              </div>
            )}

            {/* BATCH UPDATES */}
            {activeSection === 'Batch updates' && (
              <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-white">
                    <FileSpreadsheet className="w-4 h-4 text-[#00F0FF] shrink-0" />
                    <h3 className="font-headline text-base font-bold">Batch wallet overrides</h3>
                  </div>
                  <p className="text-xs text-[#94a3b8]">
                    Apply up to 100 unique wallet addresses in one simulated action.
                  </p>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#c6c6cc]">
                    One wallet and amount per line (CSV)
                  </span>
                  <textarea
                    rows={8}
                    value={batchCsvInput}
                    onChange={(e) => setBatchCsvInput(e.target.value)}
                    disabled={!isDemo}
                    placeholder={'0x…, 10\n0x…, 0.1'}
                    className="w-full rounded-xl bg-[#081422] border border-[#1c2b3b] p-3.5 text-xs font-mono text-white placeholder-[#56697e] focus:outline-none focus:border-[#00F0FF] disabled:opacity-45 resize-y"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!isDemo}
                    onClick={() =>
                      setBatchCsvInput(`${SAMPLE_WALLET_A}, 10\n${SAMPLE_WALLET_B}, 0.1`)
                    }
                    className="min-h-[42px] px-4 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#1c2b3b] text-xs font-semibold text-[#d4e4fa] whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    Insert sample
                  </button>
                  <button
                    type="button"
                    disabled={!isDemo}
                    onClick={() =>
                      stageSimulationAction({ type: 'batch', input: batchCsvInput })
                    }
                    className="min-h-[42px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    <span>Review batch</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </section>
            )}

            {/* DEX POOLS */}
            {activeSection === 'DEX pools' && (
              <div className="space-y-4">
                <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-white">
                      <Droplets className="w-4 h-4 text-[#00F0FF] shrink-0" />
                      <h3 className="font-headline text-base font-bold">Registered DEX pools</h3>
                    </div>
                    <p className="text-xs text-[#94a3b8]">
                      Simulation registration or testnet read-only membership check.
                    </p>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#c6c6cc]">Pool address</span>
                    <input
                      value={poolAddressInput}
                      onChange={(e) => setPoolAddressInput(e.target.value)}
                      placeholder="0x…"
                      className="w-full min-h-[42px] rounded-xl bg-[#081422] border border-[#1c2b3b] px-3.5 py-2 text-xs font-mono text-white placeholder-[#56697e] focus:outline-none focus:border-[#00F0FF]"
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {isDemo ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setPoolAddressInput(SAMPLE_POOL)}
                          className="min-h-[42px] px-4 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#1c2b3b] text-xs font-semibold text-[#d4e4fa] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          Use sample pool
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            stageSimulationAction({ type: 'pool', wallet: poolAddressInput })
                          }
                          className="min-h-[42px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          Review registration
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={!loadedContract || isBusy}
                        onClick={handleCheckPoolRegistration}
                        className="min-h-[42px] px-4 rounded-xl bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424] font-headline text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        Check registration
                      </button>
                    )}
                  </div>

                  {isDemo && simState.pools.length > 0 && (
                    <div className="divide-y divide-[#1c2b3b]/70 border-t border-[#1c2b3b] pt-2">
                      {simState.pools.map((pool) => (
                        <div key={pool} className="py-3 flex items-center gap-3 text-xs">
                          <Droplets className="w-4 h-4 text-[#00F0FF] shrink-0" />
                          <span className="font-mono text-white flex-1 min-w-0 break-all">
                            {pool}
                          </span>
                          <span className="font-mono text-[11px] text-[#00F0FF] shrink-0">
                            Simulated
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="text-xs text-[#94a3b8] leading-relaxed">
                    Simulation does not verify factory membership. Actual V3 pool must contain V2
                    token and be validated by the contract&apos;s trusted factory.
                  </p>
                </section>

                <section className="rounded-2xl bg-[#0d1d2c] border border-[#D4AF37]/30 p-5 space-y-2">
                  <div className="flex items-center gap-2 text-[#ffe088]">
                    <ShieldAlert className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <h3 className="font-headline text-base font-bold">
                      Existing pool — reference only
                    </h3>
                  </div>
                  <p className="font-mono text-xs text-white break-all">{OLD_MAINNET_POOL}</p>
                  <p className="text-xs text-[#94a3b8]">
                    Existing SPK/USDT V3 pool is tied to the old mainnet token. It cannot be
                    registered here.
                  </p>
                </section>
              </div>
            )}

            {/* TRANSACTION HISTORY */}
            {activeSection === 'Transaction history' && historyPanel}

            {/* SECURITY */}
            {activeSection === 'Security' && (
              <section className="rounded-2xl bg-[#0d1d2c] border border-[#1c2b3b] p-5 space-y-5">
                <div className="flex items-center gap-2 text-white">
                  <ShieldCheck className="w-4 h-4 text-[#00F0FF] shrink-0" />
                  <h3 className="font-headline text-base font-bold">Security and compatibility</h3>
                </div>

                <div className="space-y-4 text-xs sm:text-sm leading-relaxed text-[#c6c6cc]">
                  <div className="space-y-1">
                    <h4 className="font-headline text-sm font-bold text-[#00F0FF]">
                      Wallet security
                    </h4>
                    <p>
                      No private keys, seed phrases, signing or transaction submission. Wallet
                      connection requests account access only after checking testnet chain ID 97. A
                      read-only RPC allowlist blocks other methods. Simulation updates are not
                      authenticated ownership changes.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <h4 className="font-headline text-sm font-bold text-[#00F0FF]">
                      Contract limitations
                    </h4>
                    <p>
                      V3 pool outflows may be swaps, withdrawals, fees or flash loans. A token
                      transfer does not identify the end buyer reliably. Routed trades, unregistered
                      pools and wallet-to-wallet transfers can evade or be misclassified by limits.
                      Live integration has not been audited.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <h4 className="font-headline text-sm font-bold text-[#00F0FF]">
                      Migration and governance
                    </h4>
                    <p>
                      The existing supplied token code is non-upgradeable. A new address and pool
                      are required; no migration or deployment is included. Disclose all
                      wallet-specific permissions and use independently audited logic, multisig and
                      notice periods before any production work.
                    </p>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-[#1c2b3b]">
                    <h4 className="font-headline text-sm font-bold text-[#D4AF37]">Local data</h4>
                    <p>
                      Demo state is stored locally in this browser, not on-chain. Reset clears all
                      local simulation edits and history.
                    </p>
                    <button
                      type="button"
                      disabled={!isDemo}
                      onClick={() => setPendingAction({ type: 'reset' })}
                      className="min-h-[42px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-semibold text-rose-200 inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset simulation</span>
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* Minimal Footer */}
            <footer className="pt-4 border-t border-[#1c2b3b]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] font-mono text-[#7c90a6]">
              <span>SPIKE V2 · Testnet prototype</span>
              <span>Read-only Ethers.js · No mainnet writes</span>
            </footer>
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 bg-[#030a14]/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingAction(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm simulation"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[#0d1d2c] border border-[#00F0FF]/35 p-5 sm:p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-white">
                <ShieldCheck className="w-5 h-5 text-[#00F0FF] shrink-0" />
                <h3 className="font-headline text-lg font-bold">Confirm simulation</h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                aria-label="Close confirmation"
                className="p-2 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] text-[#94a3b8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[#d4e4fa]">
              {pendingAction.type === 'reset'
                ? 'Clear all local demo edits and history?'
                : ACTION_LABELS[pendingAction.type]}
            </p>

            {pendingAction.type !== 'reset' && (
              <div className="rounded-xl bg-[#081422] border border-[#1c2b3b] p-3.5 space-y-2 text-xs font-mono">
                {'amount' in pendingAction && pendingAction.amount && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#94a3b8]">Amount</span>
                    <span className="text-white font-bold tabular-nums">
                      {pendingAction.amount} SPK
                    </span>
                  </div>
                )}
                {'wallet' in pendingAction && pendingAction.wallet && (
                  <div className="space-y-0.5">
                    <span className="text-[#94a3b8] block">Address</span>
                    <span className="text-[#7df4ff] break-all block">{pendingAction.wallet}</span>
                  </div>
                )}
                {pendingAction.type === 'batch' && (
                  <div className="space-y-2">
                    <p className="text-white font-semibold tabular-nums">
                      {batchPreviewRows.length} wallet override
                      {batchPreviewRows.length === 1 ? '' : 's'}
                    </p>
                    <div className="max-h-52 overflow-y-auto divide-y divide-[#1c2b3b]">
                      {batchPreviewRows.map(([addr, amount]) => (
                        <div
                          key={addr}
                          className="py-2 flex items-center justify-between gap-3 text-[11px]"
                        >
                          <span className="text-[#c6c6cc] break-all">{addr}</span>
                          <span className="text-[#00F0FF] font-bold whitespace-nowrap tabular-nums">
                            {amount} SPK
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <p className="text-xs text-[#94a3b8]">
              No real transaction, wallet signature or gas fee. This modifies local demo state only.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="min-h-[42px] px-4 rounded-xl bg-[#122130] hover:bg-[#1c2b3b] border border-[#1c2b3b] text-xs font-semibold text-[#d4e4fa] cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmPendingAction}
                className={`min-h-[42px] px-4 rounded-xl font-headline text-xs font-bold cursor-pointer transition-colors ${
                  pendingAction.type === 'reset'
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'bg-[#00F0FF] hover:bg-[#7df4ff] text-[#051424]'
                }`}
              >
                {pendingAction.type === 'reset' ? 'Reset simulation' : 'Confirm simulation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
