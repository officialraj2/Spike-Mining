import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc, collection, getDocs, deleteDoc, setLogLevel, query, where } from 'firebase/firestore';
import fs from 'fs';
import path from 'path';

let firestoreInstance: any = null;
let firebaseConfig: any = null;

try {
  setLogLevel('silent');
} catch {}

let quotaExhaustedUntil = 0;

export function isQuotaExhausted(): boolean {
  return Date.now() < quotaExhaustedUntil;
}

export function markQuotaExhausted() {
  quotaExhaustedUntil = Date.now() + 30 * 60 * 1000; // pause for 30 minutes
  console.warn('[Firebase Server] Free daily write quota reached; write sync paused. Local persistent database remains active.');
}

try {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    const apps = getApps();
    const app = apps.length === 0 ? initializeApp(firebaseConfig, 'spike-server') : apps[0];
    firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    console.log('[Firebase Server] Initialized Firestore connected to database:', firebaseConfig.firestoreDatabaseId);
  }
} catch (err) {
  console.error('[Firebase Server] Failed to initialize Firebase:', err);
}

export const firestore = firestoreInstance;
export const config = firebaseConfig;

export async function syncDocument(collectionName: string, docId: string, data: any): Promise<boolean> {
  if (!firestore || isQuotaExhausted()) return false;
  try {
    const cleanId = docId.replace(/[^a-zA-Z0-9_.-]/g, '_');
    await setDoc(doc(firestore, collectionName, cleanId), {
      ...data,
      _syncedAt: new Date().toISOString(),
    }, { merge: true });
    return true;
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota limit exceeded')) {
      markQuotaExhausted();
      return false;
    }
    console.warn(`[Firebase Server] Sync notice for ${collectionName}/${docId}:`, msg);
    return false;
  }
}

export async function syncEntireDatabase(dbData: any): Promise<{
  success: boolean;
  synced: { users: number; nodes: number; transactions: number; settings: boolean };
  error?: string;
}> {
  if (!firestore || isQuotaExhausted()) {
    return { success: false, synced: { users: 0, nodes: 0, transactions: 0, settings: false }, error: 'Firestore write quota reached or paused' };
  }

  try {
    let usersCount = 0;
    let nodesCount = 0;
    let txCount = 0;

    // Sync settings
    if (dbData.settings) {
      await setDoc(doc(firestore, 'settings', 'global'), {
        ...dbData.settings,
        _syncedAt: new Date().toISOString(),
      }, { merge: true });
    }

    // Sync users
    if (Array.isArray(dbData.users)) {
      for (const user of dbData.users) {
        if (user.address) {
          await syncDocument('users', user.address, user);
          usersCount++;
        }
      }
    }

    // Sync nodes
    if (Array.isArray(dbData.nodes)) {
      for (const node of dbData.nodes) {
        if (node.id) {
          await syncDocument('nodes', node.id, node);
          nodesCount++;
        }
      }
    }

    // Sync transactions
    if (Array.isArray(dbData.transactions)) {
      for (const tx of dbData.transactions) {
        if (tx.id) {
          await syncDocument('transactions', tx.id, tx);
          txCount++;
        }
      }
    }

    return {
      success: true,
      synced: {
        users: usersCount,
        nodes: nodesCount,
        transactions: txCount,
        settings: true,
      },
    };
  } catch (err: any) {
    console.error('[Firebase Server] Full sync error:', err);
    return {
      success: false,
      synced: { users: 0, nodes: 0, transactions: 0, settings: false },
      error: err?.message || String(err),
    };
  }
}

/**
 * Loads all users and referrals from Firestore directly into local database
 * Normalizes referral codes and canonical 0x addresses so every partner is counted
 */
export async function loadFirestoreDataIntoDb(dbInstance: any): Promise<{
  success: boolean;
  usersLoaded: number;
  referralsLoaded: number;
  nodesLoaded: number;
  transactionsLoaded: number;
}> {
  if (!firestore) return { success: false, usersLoaded: 0, referralsLoaded: 0, nodesLoaded: 0, transactionsLoaded: 0 };
  try {
    let usersLoaded = 0;
    let referralsLoaded = 0;
    let nodesLoaded = 0;
    let transactionsLoaded = 0;
    const userCodeMap = new Map<string, string>(); // code/slice -> canonical address

    // 1. Fetch all users from Firestore
    const usersSnap = await getDocs(collection(firestore, 'users'));
    usersSnap.forEach((d) => {
      const data = d.data();
      const addr = (data.address || d.id || '').trim();
      if (addr && addr.startsWith('0x') && addr.length === 42) {
        const norm = addr.toLowerCase();
        const code = data.referralCode || `SPK-${norm.slice(2, 8).toUpperCase()}`;
        dbInstance.upsertUser({
          ...data,
          address: addr,
          referralCode: code,
        });
        userCodeMap.set(code.toLowerCase(), norm);
        userCodeMap.set(norm.slice(2, 8), norm);
        usersLoaded++;
      }
    });

    // 2. Fetch all referrals from Firestore
    const refSnap = await getDocs(collection(firestore, 'referrals'));
    refSnap.forEach((d) => {
      const data = d.data();
      let refAddr = (data.referrerAddress || '').trim();
      const refereeAddr = (data.refereeAddress || '').trim();
      if (!refAddr || !refereeAddr) return;

      // Normalize referrerAddress if it was saved as code (e.g. SPK-3471E0)
      if (refAddr.toUpperCase().startsWith('SPK-') || refAddr.toUpperCase().startsWith('SPIKE-')) {
        const cleanCode = refAddr.toLowerCase();
        const codeSlice = refAddr.replace(/^(spike-|spk-)/i, '').toLowerCase();
        const resolved = userCodeMap.get(cleanCode) || userCodeMap.get(codeSlice);
        if (resolved) {
          refAddr = resolved;
        } else if (/^[a-f0-9]{6}$/i.test(codeSlice)) {
          const matchU = dbInstance.data.users.find((u: any) =>
            String(u?.address || '').toLowerCase().includes(codeSlice)
          );
          if (matchU) {
            refAddr = matchU.address;
          }
        }
      }

      // Check if already in memory by ID or refereeAddress
      const existingIdx = dbInstance.data.referrals.findIndex(
        (r: any) =>
          r.id === d.id ||
          String(r?.refereeAddress || '').toLowerCase() === refereeAddr.toLowerCase()
      );

      if (existingIdx >= 0) {
        const existing = dbInstance.data.referrals[existingIdx];
        if (String(existing?.referrerAddress || '').toLowerCase() !== refAddr.toLowerCase()) {
          existing.referrerAddress = refAddr;
          referralsLoaded++;
        }
        if (data.tier) existing.tier = data.tier;
        if (data.commissionUsdt !== undefined) existing.commissionUsdt = Number(data.commissionUsdt);
      } else if (refAddr.toLowerCase() !== refereeAddr.toLowerCase()) {
        dbInstance.data.referrals.push({
          id: data.id || d.id,
          referrerAddress: refAddr,
          refereeAddress: refereeAddr,
          tier: data.tier || 1,
          commissionUsdt: Number(data.commissionUsdt) || 0,
          volumeUsdt: Number(data.volumeUsdt) || 150.0,
          createdAt: data.createdAt || data.timestamp || new Date().toISOString(),
        });
        referralsLoaded++;
      }

      // Also ensure referee user has referredBy bound to the sponsor
      const refUser = dbInstance.getUser(refereeAddr.toLowerCase());
      if (refUser) {
        if (!refUser.referredBy || refUser.referredBy.toLowerCase() !== refAddr.toLowerCase()) {
          refUser.referredBy = refAddr;
        }
      } else {
        dbInstance.upsertUser({
          address: refereeAddr,
          referredBy: refAddr,
        });
      }
    });

    // 3. Fetch nodes from Firestore
    try {
      const nodesSnap = await getDocs(collection(firestore, 'nodes'));
      nodesSnap.forEach((d) => {
        const data = d.data() || {};
        const nodeId = data.id || d.id;
        if (!nodeId) return;
        const cleanUserAddr = typeof data.userAddress === 'string' ? data.userAddress.trim() : '';
        // Skip synthetic probe or orphaned node documents without a wallet owner
        if (!cleanUserAddr || String(nodeId).startsWith('probe_')) return;
        const normalizedNode = { ...data, id: nodeId, userAddress: cleanUserAddr };
        const existingIdx = dbInstance.data.nodes.findIndex((n: any) => n.id === nodeId);
        if (existingIdx >= 0) {
          dbInstance.data.nodes[existingIdx] = { ...dbInstance.data.nodes[existingIdx], ...normalizedNode };
        } else {
          dbInstance.data.nodes.push(normalizedNode);
          nodesLoaded++;
        }
      });
    } catch (nodeErr) {
      console.warn('[Firebase Server] Node hydration notice:', nodeErr);
    }

    // 4. Fetch transactions from Firestore
    try {
      const txSnap = await getDocs(collection(firestore, 'transactions'));
      txSnap.forEach((d) => {
        const data = d.data() || {};
        const txId = data.id || d.id;
        if (!txId) return;
        const cleanUserAddr = typeof data.userAddress === 'string' ? data.userAddress.trim() : '';
        const exists = dbInstance.data.transactions.some(
          (t: any) => t.id === txId || (data.txHash && t.txHash === data.txHash)
        );
        if (!exists) {
          dbInstance.data.transactions.push({ ...data, id: txId, userAddress: cleanUserAddr });
          transactionsLoaded++;
        }
      });
    } catch (txErr) {
      console.warn('[Firebase Server] Transaction hydration notice:', txErr);
    }

    // 5. Fetch mining sessions from Firestore
    try {
      const sessionsSnap = await getDocs(collection(firestore, 'mining_sessions'));
      if (!dbInstance.data.miningSessions) dbInstance.data.miningSessions = [];
      sessionsSnap.forEach((d) => {
        const data = d.data() as any;
        const sessionId = data.sessionId || d.id;
        const userAddress = (data.userAddress || '').trim().toLowerCase();
        if (!userAddress) return;

        const exists = dbInstance.data.miningSessions.some((s: any) => s.sessionId === sessionId);
        if (!exists) {
          dbInstance.data.miningSessions.unshift({
            ...data,
            sessionId,
            userAddress,
          });
        }

        // If session was started within 24 hours (86,400,000 ms), ensure user and node are active
        const elapsed = Date.now() - (data.startTime || 0);
        if (data.startTime && elapsed < 24 * 3600 * 1000) {
          const user = dbInstance.upsertUser({ address: userAddress });
          user.hasActivatedMining = true;
          user.hasDepositedTreasury = true;
          if (!user.miningCycleStartTime) {
            user.miningCycleStartTime = data.startTime;
          }

          // Ensure node is in fleet
          const hasMiningNode = (dbInstance.data.nodes || []).some(
            (n: any) => String(n?.userAddress || '').toLowerCase() === userAddress && n.status === 'mining'
          );
          if (!hasMiningNode) {
            dbInstance.data.nodes.unshift({
              id: `spk-node-${data.startTime}-${userAddress.slice(2, 6)}`,
              userAddress,
              name: data.nodeName || 'SPIKE ASIC Rig #1',
              region: 'US-East (Stratum Cluster)',
              status: 'mining',
              hashrate: data.hashrateVh || 100,
              temperature: 64,
              shareAcceptance: 99.98,
              fanSpeed: 75,
              powerUsage: 1400,
              uptimeDays: 1,
              algorithm: 'SHA-256 (Stratum)',
              logs: [
                `24-Hour Mining Cycle Active [Level: ${data.tierName || 'Falcon Titan Apex'} · ${data.hashrateVh || 100} VH/s]`,
                'Stratum+SSL target diff accepted: 1048576 (hash: 00000000...a4f2)',
              ],
              costUsdt: data.treasuryContributionUsdt || 5.0,
              deployedAt: data.startDateIso || new Date(data.startTime).toISOString(),
            });
            nodesLoaded++;
          }
        }
      });
    } catch (sessionErr) {
      console.warn('[Firebase Server] Mining sessions hydration notice:', sessionErr);
    }

    // 6. Fetch global settings if present
    try {
      const settingsDoc = await getDoc(doc(firestore, 'settings', 'global'));
      if (settingsDoc.exists()) {
        const sData = settingsDoc.data();
        const mergedSettings = { ...dbInstance.data.settings, ...sData };
        const tAddr = String(mergedSettings.treasuryWalletAddress || '').toLowerCase();
        if (
          !tAddr ||
          tAddr === '0xde7bfcade6f9bcc411ac67d970a4618054b8a4c7' ||
          tAddr === '0x3471e07c4d2f7e11c155760a7b386e616b5c3715'
        ) {
          mergedSettings.treasuryWalletAddress = '0xD833e2f6fC850cFe3B39F49e34F9231f0AB2b6bF';
        }
        if (typeof mergedSettings.christmasThemeEnabled !== 'boolean') {
          mergedSettings.christmasThemeEnabled = true;
        }
        dbInstance.data.settings = mergedSettings;
      }
    } catch {}

    dbInstance.save();
    console.log(
      `[Firebase Server] Successfully synced Firestore data: ${usersLoaded} users, ${referralsLoaded} new referrals, ${nodesLoaded} nodes, ${transactionsLoaded} transactions.`
    );
    return { success: true, usersLoaded, referralsLoaded, nodesLoaded, transactionsLoaded };
  } catch (err: any) {
    console.error('[Firebase Server] Error loading data from Firestore:', err);
    return { success: false, usersLoaded: 0, referralsLoaded: 0, nodesLoaded: 0, transactionsLoaded: 0 };
  }
}

/**
 * On-demand real-time sync for referral networks from Cloud Firestore into in-memory database.
 * Syncs all direct and downline referral relationships so team calculations are 100% accurate.
 */
export async function syncReferralsForUser(dbInstance: any, walletAddress: string): Promise<number> {
  if (!firestore) return 0;
  let updatedCount = 0;
  try {
    // 1. Fetch all documents from Firestore 'referrals' collection
    const refSnap = await getDocs(collection(firestore, 'referrals')).catch(() => null);
    if (refSnap && !refSnap.empty) {
      refSnap.forEach((d) => {
        const data = d.data();
        let refAddr = (data.referrerAddress || data.referrer || data.referralCode || '').trim().toLowerCase();
        const refereeAddr = (data.refereeAddress || data.address || d.id.replace(/^ref_/, '') || '').trim().toLowerCase();
        if (!refAddr || !refereeAddr || refAddr === refereeAddr) return;

        // If referrerAddress is code, resolve to full user address if available
        if (refAddr.startsWith('spk-') || refAddr.startsWith('spike-')) {
          const slice = refAddr.replace(/^(spike-|spk-)/i, '').toLowerCase();
          const matchUser = dbInstance.data.users.find((u: any) =>
            String(u?.address || '').toLowerCase().includes(slice)
          );
          if (matchUser) refAddr = String(matchUser.address || '').toLowerCase();
        }

        const existingIdx = dbInstance.data.referrals.findIndex(
          (r: any) => r.id === d.id || String(r?.refereeAddress || '').toLowerCase() === refereeAddr
        );

        if (existingIdx >= 0) {
          const existing = dbInstance.data.referrals[existingIdx];
          if (String(existing?.referrerAddress || '').toLowerCase() !== refAddr) {
            existing.referrerAddress = refAddr;
            updatedCount++;
          }
        } else {
          dbInstance.data.referrals.unshift({
            id: data.id || d.id,
            referrerAddress: refAddr,
            refereeAddress: refereeAddr,
            tier: data.tier || 1,
            commissionUsdt: Number(data.commissionUsdt) || 0,
            volumeUsdt: Number(data.volumeUsdt) || 150.0,
            createdAt: data.createdAt || data.timestamp || new Date().toISOString(),
          });
          updatedCount++;
        }

        // Ensure referee user has referredBy
        const refUser = dbInstance.getUser(refereeAddr);
        if (refUser) {
          if (!refUser.referredBy || refUser.referredBy.toLowerCase() !== refAddr) {
            refUser.referredBy = refAddr;
            updatedCount++;
          }
        } else {
          dbInstance.upsertUser({
            address: refereeAddr,
            referredBy: refAddr,
          });
          updatedCount++;
        }
      });
    }

    // 2. Fetch all documents from Firestore 'users' collection to capture referredBy links
    const userSnap = await getDocs(collection(firestore, 'users')).catch(() => null);
    if (userSnap && !userSnap.empty) {
      userSnap.forEach((d) => {
        const uData = d.data();
        const addr = (uData.address || d.id || '').trim().toLowerCase();
        const referredBy = (uData.referredBy || '').trim().toLowerCase();
        if (addr && referredBy && addr !== referredBy) {
          const existingUser = dbInstance.getUser(addr);
          if (existingUser) {
            if (!existingUser.referredBy || existingUser.referredBy.toLowerCase() !== referredBy) {
              existingUser.referredBy = referredBy;
              updatedCount++;
            }
          } else {
            dbInstance.upsertUser({
              address: addr,
              referredBy: referredBy,
              referralCode: uData.referralCode || `SPK-${addr.slice(2, 8).toUpperCase()}`,
            });
            updatedCount++;
          }
        }
      });
    }

    // 3. Sync referral_bonus & milestone_reward transactions created directly from client/static hosting
    const bonusSnap = await getDocs(
      query(collection(firestore, 'transactions'), where('type', 'in', ['referral_bonus', 'milestone_reward']))
    ).catch(() => null);
    if (bonusSnap && !bonusSnap.empty) {
      bonusSnap.forEach((d) => {
        const data = d.data() || {};
        const txId = data.id || d.id;
        if (!txId) return;
        const exists = (dbInstance.data.transactions || []).some(
          (t: any) => t.id === txId || (data.txHash && t.txHash === data.txHash)
        );
        if (!exists) {
          dbInstance.data.transactions.push({
            ...data,
            id: txId,
            userAddress: String(data.userAddress || '').trim(),
          });
          updatedCount++;
        }
      });
    }

    // 4. Sync withdrawals for this wallet from Firestore so separate referral/milestone checks prevent double withdrawal
    const targetNorm = String(walletAddress || '').toLowerCase().trim();
    if (targetNorm) {
      const wSnap = await getDocs(
        query(collection(firestore, 'withdrawals'), where('userAddress', '==', targetNorm))
      ).catch(() => null);
      if (wSnap && !wSnap.empty) {
        if (!Array.isArray(dbInstance.data.withdrawalRequests)) dbInstance.data.withdrawalRequests = [];
        wSnap.forEach((d) => {
          const data = d.data() || {};
          const wId = data.id || d.id;
          if (!wId) return;
          const idx = dbInstance.data.withdrawalRequests.findIndex((w: any) => w.id === wId);
          const normalized = {
            ...data,
            id: wId,
            userAddress: String(data.userAddress || targetNorm).toLowerCase(),
            destinationAddress: String(data.destinationAddress || data.userAddress || targetNorm).toLowerCase(),
            amount: Number(data.amount) || 0,
            source: data.source || 'milestone_reward',
            status: data.status || 'pending',
          };
          if (idx >= 0) {
            dbInstance.data.withdrawalRequests[idx] = { ...dbInstance.data.withdrawalRequests[idx], ...normalized };
          } else {
            dbInstance.data.withdrawalRequests.unshift(normalized);
          }
          updatedCount++;
        });
      }
    }

    if (updatedCount > 0) {
      dbInstance.save();
    }
  } catch (err) {
    console.warn('[Firebase Server] syncReferralsForUser notice:', err);
  }
  return updatedCount;
}

/**
 * Purges all non-master documents from Firestore collections (users, nodes, referrals, transactions)
 */
export async function purgeNonMasterFirestoreData(masterAddresses: string[]): Promise<{
  success: boolean;
  deletedUsers: number;
  deletedNodes: number;
  deletedReferrals: number;
  deletedTransactions: number;
  deletedWithdrawals: number;
  deletedSessions: number;
  deletedAuditLogs: number;
}> {
  if (!firestore) {
    return {
      success: false,
      deletedUsers: 0,
      deletedNodes: 0,
      deletedReferrals: 0,
      deletedTransactions: 0,
      deletedWithdrawals: 0,
      deletedSessions: 0,
      deletedAuditLogs: 0,
    };
  }
  const masterLower = masterAddresses.map((a) => a.toLowerCase().trim());
  let deletedUsers = 0;
  let deletedNodes = 0;
  let deletedReferrals = 0;
  let deletedTransactions = 0;
  let deletedWithdrawals = 0;
  let deletedSessions = 0;
  let deletedAuditLogs = 0;

  try {
    // Delete all nodes completely (active mining rigs reset to 0)
    const nodesSnap = await getDocs(collection(firestore, 'nodes'));
    for (const d of nodesSnap.docs) {
      await deleteDoc(d.ref).catch(() => {});
      deletedNodes++;
    }

    // Delete non-master users and reset master user documents (clearing bond, mining & milestone flags)
    const usersSnap = await getDocs(collection(firestore, 'users'));
    for (const d of usersSnap.docs) {
      const data = d.data();
      const addr = (data.address || d.id || '').toLowerCase().trim();
      if (!masterLower.includes(addr)) {
        await deleteDoc(d.ref).catch(() => {});
        deletedUsers++;
      } else {
        await setDoc(d.ref, {
          address: data.address || addr,
          balanceUsdt: 0,
          balanceBnb: 0,
          balanceSpk: 0,
          referredBy: null,
          role: 'master',
          status: 'active',
          totalMined: 0,
          hasDepositedTreasury: false,
          hasActivatedMining: false,
          miningCycleStartTime: 0,
          _syncedAt: new Date().toISOString(),
        }, { merge: true }).catch(() => {});
      }
    }

    // Delete all referral bindings so all bond addresses & team milestones start at 0
    const refSnap = await getDocs(collection(firestore, 'referrals'));
    for (const d of refSnap.docs) {
      await deleteDoc(d.ref).catch(() => {});
      deletedReferrals++;
    }

    // Delete all mining sessions
    try {
      const sessionSnap = await getDocs(collection(firestore, 'miningSessions'));
      for (const d of sessionSnap.docs) {
        await deleteDoc(d.ref).catch(() => {});
        deletedSessions++;
      }
    } catch {}
    try {
      const sessionSnap2 = await getDocs(collection(firestore, 'mining_sessions'));
      for (const d of sessionSnap2.docs) {
        await deleteDoc(d.ref).catch(() => {});
        deletedSessions++;
      }
    } catch {}

    // Delete all transactions (includes milestone rewards, referral bonuses, claims, activations)
    const txSnap = await getDocs(collection(firestore, 'transactions'));
    for (const d of txSnap.docs) {
      await deleteDoc(d.ref).catch(() => {});
      deletedTransactions++;
    }

    // Delete all withdrawal requests (including milestone reward withdrawals)
    try {
      const wdSnap = await getDocs(collection(firestore, 'withdrawals'));
      for (const d of wdSnap.docs) {
        await deleteDoc(d.ref).catch(() => {});
        deletedWithdrawals++;
      }
    } catch {}

    // Delete all audit logs
    try {
      const auditSnap = await getDocs(collection(firestore, 'auditLogs'));
      for (const d of auditSnap.docs) {
        await deleteDoc(d.ref).catch(() => {});
        deletedAuditLogs++;
      }
    } catch {}

    // Reset global treasury balance in settings/global
    try {
      await setDoc(doc(firestore, 'settings', 'global'), {
        maintenanceMode: false,
        treasuryBalanceUsdt: 0,
        treasuryWalletAddress: '0xD833e2f6fC850cFe3B39F49e34F9231f0AB2b6bF',
        _syncedAt: new Date().toISOString(),
      }, { merge: true });
    } catch {}

    console.log(
      `[Firebase Server] Purged records: ${deletedUsers} users, ${deletedNodes} nodes, ${deletedReferrals} referrals, ${deletedTransactions} transactions, ${deletedWithdrawals} withdrawals, ${deletedSessions} sessions.`
    );
    return {
      success: true,
      deletedUsers,
      deletedNodes,
      deletedReferrals,
      deletedTransactions,
      deletedWithdrawals,
      deletedSessions,
      deletedAuditLogs,
    };
  } catch (err) {
    console.warn('[Firebase Server] Error purging non-master documents:', err);
    return {
      success: false,
      deletedUsers,
      deletedNodes,
      deletedReferrals,
      deletedTransactions,
      deletedWithdrawals,
      deletedSessions,
      deletedAuditLogs,
    };
  }
}

