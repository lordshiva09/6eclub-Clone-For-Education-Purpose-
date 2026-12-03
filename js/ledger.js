(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.CLUB_LEDGER = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LEDGER_SCHEMA_VERSION = 4;
  const PLATFORM_LAUNCH_KEY = '2026-11-09';
  const IST_OFFSET_MS = 330 * 60 * 1000;

  // 6E.CLUB TEAM ZARA DAILY SALARY SYSTEM
  const SALARY_CHART = [
    { depositNumber: 5,   minTeamDeposit: 2500,   salary: 300 },
    { depositNumber: 10,  minTeamDeposit: 5000,   salary: 600 },
    { depositNumber: 25,  minTeamDeposit: 10000,  salary: 1100 },
    { depositNumber: 50,  minTeamDeposit: 30000,  salary: 3100 },
    { depositNumber: 75,  minTeamDeposit: 55000,  salary: 5100 },
    { depositNumber: 100, minTeamDeposit: 80000,  salary: 8100 },
    { depositNumber: 150, minTeamDeposit: 130000, salary: 13000 },
    { depositNumber: 250, minTeamDeposit: 250000, salary: 25000 },
    { depositNumber: 500, minTeamDeposit: 500000, salary: 50000 }
  ];

  // 6E.CLUB TEAM ZARA ADS FEE CHART
  const ADS_FEE_CHART = [
    { fr: 10,  fee: 2000 },
    { fr: 20,  fee: 4000 },
    { fr: 30,  fee: 6000 },
    { fr: 50,  fee: 10000 },
    { fr: 70,  fee: 15000 },
    { fr: 100, fee: 25000 },
    { fr: 150, fee: 35000 },
    { fr: 250, fee: 55000 },
    { fr: 350, fee: 75000 },
    { fr: 500, fee: 100000 }
  ];

  const pad2 = (v) => String(v).padStart(2, '0');

  function toIstDate(d) {
    const base = d instanceof Date ? d : new Date(d || Date.now());
    return new Date(base.getTime() + IST_OFFSET_MS);
  }

  function getCurrentIstDateKey(d) {
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    const ist = toIstDate(d || new Date());
    return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
  }

  function getLocalDateKey(d) {
    if (!d) return getCurrentIstDateKey(new Date());
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    if (d instanceof Date) {
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }
    return getCurrentIstDateKey(d);
  }

  function addDaysToKey(dateKey, deltaDays) {
    const parts = String(dateKey || PLATFORM_LAUNCH_KEY).split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], (parts[1] || 1) - 1, (parts[2] || 1) + Number(deltaDays || 0)));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function diffDaysBetweenKeys(newerKey, olderKey) {
    const p1 = String(newerKey).split('-').map(Number);
    const p2 = String(olderKey).split('-').map(Number);
    const t1 = Date.UTC(p1[0], p1[1] - 1, p1[2]);
    const t2 = Date.UTC(p2[0], p2[1] - 1, p2[2]);
    return Math.round((t1 - t2) / 86400000);
  }

  function getReportBaseDate(d) {
    const yestKey = getReportDateKey(d || new Date());
    const [y, m, day] = yestKey.split('-').map(Number);
    return new Date(y, m - 1, day);
  }

  function getReportDateKey(d) {
    return addDaysToKey(getCurrentIstDateKey(d || new Date()), -1);
  }

  function getActiveReportDates(maxDays = 30, baseDate) {
    const baseKey = baseDate ? getLocalDateKeyFromLocalObj(baseDate) : getReportDateKey(new Date());
    const dates = [];
    for (let i = 0; i < maxDays; i++) {
      const dk = addDaysToKey(baseKey, -i);
      if (dk < PLATFORM_LAUNCH_KEY) break;
      dates.push(dk);
    }
    return dates;
  }

  function getLocalDateKeyFromLocalObj(d) {
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    if (d instanceof Date) {
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }
    return getReportDateKey(new Date());
  }

  function makeDailyRng(seedStr) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let s = h >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fmtInrMoney(n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtChangeAmount(val) {
    const num = Number(val || 0);
    const abs = Math.abs(num);
    const isInt = Math.abs(abs - Math.round(abs)) < 1e-6;
    const mag = isInt ? String(Math.round(abs)) : abs.toFixed(2);
    return (num >= 0 ? '+' : '-') + mag;
  }

  function getDailyEarnStats(dateKey) {
    const key = dateKey || getReportDateKey();
    const rng = makeDailyRng('6ECLUB_DAILY_EARN_' + key);
    const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));

    // Yesterday Total Commission: 4000 - 6000
    const yesterdayCommission = +(randInt(4000, 5999) + (randInt(0, 99) / 100)).toFixed(2);

    // Base Direct & Team Invitees (keeps commission & first-deposit RNG stream untouched):
    const baseDirDep = randInt(70, 90);
    const baseDirReg = randInt(Math.max(80, baseDirDep), 110);
    const baseDirDepAmt = baseDirDep * 500 + randInt(5000, 9000);
    const dirFirstDep = baseDirDep - randInt(10, 20);

    const baseTeamDep = randInt(20, 40);
    const baseTeamReg = randInt(Math.max(30, baseTeamDep), 50);
    const baseTeamDepAmt = baseTeamDep * 500 + randInt(1000, 2000);
    const teamFirstDep = baseTeamDep;

    const thisWeek = +(yesterdayCommission * (4.2 + rng() * 2.1)).toFixed(2);
    const totalCommission = +(thisWeek * (2.6 + rng() * 1.4)).toFixed(2);

    // Keep (Direct + Team Deposit Users) - (Direct + Team First Deposit Users) in [30..40]
    // by increasing Deposit Users while matching Invitees Overview Level 1 / daily Deposit number:
    const gapRng = makeDailyRng('6ECLUB_OV_DEPGAP_' + key);
    const gap = 30 + Math.floor(gapRng() * 11);
    const dirGap = Math.round(gap * 0.65);
    const teamGap = gap - dirGap;

    const dirDepUsers = dirFirstDep + dirGap;
    const teamDepUsers = teamFirstDep + teamGap;
    const dirReg = Math.max(baseDirReg, dirDepUsers + 4 + Math.floor(gapRng() * 12));
    const teamReg = Math.max(baseTeamReg, teamDepUsers + 3 + Math.floor(gapRng() * 9));
    const dirDepAmountVal = Math.max(baseDirDepAmt, dirDepUsers * 640 + 4000 + Math.floor(gapRng() * 2500));
    const teamDepAmountVal = Math.max(baseTeamDepAmt, teamDepUsers * 640 + 1000 + Math.floor(gapRng() * 1500));

    return {
      dateKey: key,
      yesterdayCommission,
      thisWeek,
      totalCommission,
      directCount: dirReg,
      teamCount: teamReg,
      direct: {
        registered: dirReg,
        depositUsers: dirDepUsers,
        depositAmount: fmtInrMoney(dirDepAmountVal),
        depositAmountNum: dirDepAmountVal,
        firstDepositUsers: dirFirstDep
      },
      team: {
        registered: teamReg,
        depositUsers: teamDepUsers,
        depositAmount: fmtInrMoney(teamDepAmountVal),
        depositAmountNum: teamDepAmountVal,
        firstDepositUsers: teamFirstDep
      }
    };
  }

  function getWeeklyEarnStats(baseDate) {
    let weeklyCommission = 0;
    let weeklyDirectDeposits = 0;
    let weeklyTeamDeposits = 0;
    let totalCommission = 0;
    const dates = getActiveReportDates(30, baseDate);
    for (let i = 0; i < dates.length; i++) {
      const ds = getDailyEarnStats(dates[i]);
      totalCommission += ds.yesterdayCommission;
      if (i < 7) {
        weeklyCommission += ds.yesterdayCommission;
        weeklyDirectDeposits += ds.direct.depositUsers;
        weeklyTeamDeposits += ds.team.depositUsers;
      }
    }
    return {
      weeklyCommission: +weeklyCommission.toFixed(2),
      totalCommission: +totalCommission.toFixed(2),
      weeklyDirectDeposits,
      weeklyTeamDeposits
    };
  }

  function computeSingleDayOverview(key, levelFilter) {
    const lvl = Number(levelFilter || 0);
    const earn = getDailyEarnStats(key);
    const rng = makeDailyRng('6ECLUB_DAILY_OVERVIEW_' + key + (lvl > 1 ? '_L' + lvl : ''));
    const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));

    let depositNumber = earn.direct.depositUsers + earn.team.depositUsers;
    let firstDepositCount = earn.direct.firstDepositUsers + earn.team.firstDepositUsers;
    let depositAmount = earn.direct.depositAmountNum + earn.team.depositAmountNum;

    if (lvl >= 2) {
      const ratios = { 2: 0.45, 3: 0.32, 4: 0.28, 5: 0.25, 6: 0.22 };
      const f = ratios[lvl] || 0.22;
      firstDepositCount = Math.max(8, Math.round(firstDepositCount * f) + randInt(-2, 3));
      depositNumber = firstDepositCount + randInt(30, 40);
      depositAmount = Math.max(8000, depositNumber * 500 + 2000 + randInt(500, 2500));
    }

    const baseBettors = depositNumber + randInt(10, 20);
    const betRng = makeDailyRng('6ECLUB_OV_BETINC_' + key + (lvl > 1 ? '_L' + lvl : ''));
    const numberOfBettors = baseBettors + 20 + Math.floor(betRng() * 16);
    const totalBet = +(depositAmount * (3.1 + rng() * 0.85)).toFixed(2);
    const firstDepositAmount = Math.max(5000, depositAmount - randInt(Math.round(depositAmount * 0.14), Math.round(depositAmount * 0.24)));

    const cardSpecs = lvl >= 1
      ? [
          { prefix: String(171 + lvl), level: lvl },
          { prefix: String(172 + (lvl % 2)), level: lvl },
          { prefix: String(173 + (lvl % 2)), level: lvl },
          { prefix: String(172 + (lvl % 3)), level: lvl },
          ...(lvl === 1 ? [{ prefix: '173', level: 1 }, { prefix: '172', level: 1 }] : [])
        ]
      : [
          { prefix: '173', level: 1 },
          { prefix: '172', level: 1 },
          { prefix: '172', level: 1 },
          { prefix: '173', level: 1 },
          { prefix: '174', level: 2 },
          { prefix: '175', level: 2 }
        ];

    const usedUids = new Set();
    const records = cardSpecs.map((sp) => {
      let uid = '';
      do {
        uid = sp.prefix + String(randInt(100, 999));
      } while (usedUids.has(uid));
      usedUids.add(uid);
      const deposit = randInt(1000, 5000);
      const bet = +(deposit * (3 + rng())).toFixed(2);
      const commission = +(bet * 0.006).toFixed(2);
      return { uid, level: sp.level, deposit, bet, commission, firstDeposit: true, time: key };
    });

    const invitees = records.map(r => ({ uid: r.uid, level: r.level, joinedAt: key, firstDeposit: r.deposit }));
    for (let j = 0; j < 2; j++) {
      let pUid = '';
      do {
        pUid = '171' + String(randInt(100, 999));
      } while (usedUids.has(pUid));
      usedUids.add(pUid);
      invitees.push({ uid: pUid, level: lvl >= 1 ? lvl : 1, joinedAt: key, firstDeposit: 0 });
    }

    return {
      dateKey: key,
      baseBettors,
      summary: {
        depositNumber,
        depositAmount,
        numberOfBettors,
        totalBet,
        firstDepositCount,
        firstDepositAmount
      },
      records,
      invitees
    };
  }

  // Requirement 1: Salary Calculation Based on Deposit Members (Salary Chart)
  function calculateSalaryFromChart(depositMembers, teamDepositAmount) {
    const count = Number(depositMembers || 0);
    const hasMinVolume = teamDepositAmount == null || Number(teamDepositAmount) >= 2500;
    if (count < 5 || !hasMinVolume) return 0;
    let salary = 0;
    for (const tier of SALARY_CHART) {
      if (count >= tier.depositNumber) {
        salary = tier.salary;
      }
    }
    return salary;
  }

  // Requirement 2: Ads Fund Generation from Ads Fee Chart (clamped 10,000 .. 15,000)
  function calculateAdsFundTotal(frCount) {
    const fr = Number(frCount || 0);
    if (fr <= 0) return 10000;
    let raw = ADS_FEE_CHART[0].fee;
    if (fr <= ADS_FEE_CHART[0].fr) {
      raw = (fr / ADS_FEE_CHART[0].fr) * ADS_FEE_CHART[0].fee;
    } else if (fr >= ADS_FEE_CHART[ADS_FEE_CHART.length - 1].fr) {
      raw = ADS_FEE_CHART[ADS_FEE_CHART.length - 1].fee;
    } else {
      for (let i = 0; i < ADS_FEE_CHART.length - 1; i++) {
        const a = ADS_FEE_CHART[i];
        const b = ADS_FEE_CHART[i + 1];
        if (fr >= a.fr && fr <= b.fr) {
          raw = a.fee + ((fr - a.fr) / (b.fr - a.fr)) * (b.fee - a.fee);
          break;
        }
      }
    }
    const rounded = Math.round(raw / 1000) * 1000;
    return Math.max(10000, Math.min(15000, rounded));
  }

  function splitAdsFundChunks(totalAmount) {
    const clamped = Math.max(10000, Math.min(15000, Math.round(Number(totalAmount || 10000) / 1000) * 1000));
    return [clamped];
  }

  // Requirement 4: Withdrawal leaving a natural random-looking final balance (e.g. 279.03, 370.xx, 736.xx)
  function computeWithdrawalLeavingRemainder(availableBalance) {
    const avail = Number(availableBalance || 0);
    if (avail < 1500) return 0;
    const rem1000 = +(avail % 1000).toFixed(2);
    let wd = Math.floor(avail / 1000) * 1000;
    if (rem1000 < 250) {
      wd -= 500;
    }
    if (wd <= 0 || +(avail - wd).toFixed(2) < 200) return 0;
    return wd;
  }

  function formatSecToTimeStr(dateKey, totalSec) {
    const sec = Math.max(0, Math.min(86399, Math.floor(totalSec)));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${dateKey} ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  // Requirement 5: Distinct chronological timestamps for Commission, Salary, Ads Fund chunks, Withdraw
  function generateChronologicalDaySeconds(adsCount, settleKey, nowDate, rng) {
    const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));
    const commSec = randInt(19 * 60, 84 * 60);                            // 00:19 - 01:24
    const salarySec = randInt(11 * 3600 + 6 * 60, 13 * 3600 + 18 * 60);   // 11:06 - 13:18

    const adsSecs = [];
    let cursor = randInt(13 * 3600 + 48 * 60, 14 * 3600 + 28 * 60);       // ~13:48 - 14:28
    for (let i = 0; i < adsCount; i++) {
      adsSecs.push(cursor);
      cursor += randInt(34 * 60, 62 * 60);
    }

    const minWdSec = Math.max(17 * 3600 + 35 * 60, cursor + randInt(28 * 60, 52 * 60));
    const wdSec = Math.min(22 * 3600 + 35 * 60, Math.max(minWdSec, randInt(17 * 3600 + 50 * 60, 19 * 3600 + 25 * 60)));

    const rawSecs = [commSec, salarySec, ...adsSecs, wdSec];
    const istNow = toIstDate(nowDate || new Date());
    const todayKey = getCurrentIstDateKey(nowDate || new Date());

    if (settleKey === todayKey) {
      const nowSecOfDay = istNow.getUTCHours() * 3600 + istNow.getUTCMinutes() * 60 + istNow.getUTCSeconds();
      const ceiling = Math.max(rawSecs.length * 65, nowSecOfDay - randInt(140, 290));
      if (rawSecs[rawSecs.length - 1] > ceiling) {
        const spanStart = Math.min(820, Math.max(45, Math.floor(ceiling * 0.04)) + randInt(7, 49));
        const spanEnd = ceiling;
        const maxOrig = rawSecs[rawSecs.length - 1];
        const minOrig = rawSecs[0];
        let prev = -1;
        return rawSecs.map((v, idx) => {
          const frac = (v - minOrig) / Math.max(1, maxOrig - minOrig);
          let scaled = Math.round(spanStart + frac * (spanEnd - spanStart));
          const minStep = idx === 0 ? 0 : Math.max(63, Math.floor((spanEnd - prev) / Math.max(1, rawSecs.length - idx + 1)));
          if (scaled <= prev + 59) scaled = prev + minStep;
          scaled = Math.min(spanEnd - (rawSecs.length - 1 - idx) * 60, scaled);
          prev = scaled;
          return formatSecToTimeStr(settleKey, scaled);
        });
      }
    }

    // Ensure strict ascending uniqueness on all days
    for (let i = 1; i < rawSecs.length; i++) {
      if (rawSecs[i] <= rawSecs[i - 1]) {
        rawSecs[i] = rawSecs[i - 1] + randInt(125, 485);
      }
    }
    return rawSecs.map(s => formatSecToTimeStr(settleKey, s));
  }

  function makeOrderId(reportKey, rng) {
    const compact = reportKey.replace(/-/g, '').slice(2); // e.g. 261130
    const digits = String(Math.floor(100000000 + rng() * 899999999));
    return `WD${compact}${digits}kHm`;
  }

  function buildDaySettlement(reportKey, startBalance, nowDate) {
    const rng = makeDailyRng('6ECLUB_LEDGER_DAY_' + reportKey);
    const earn = getDailyEarnStats(reportKey);
    const settleKey = addDaysToKey(reportKey, 1);

    const commission = +Number(earn.yesterdayCommission || 0).toFixed(2);
    const depMembers = Number(earn.direct.depositUsers || 0) + Number(earn.team.depositUsers || 0);
    const depAmount = Number(earn.direct.depositAmountNum || 0) + Number(earn.team.depositAmountNum || 0);
    const salary = calculateSalaryFromChart(depMembers, depAmount);
    const adsTotal = calculateAdsFundTotal(earn.direct.firstDepositUsers);
    const adsChunks = splitAdsFundChunks(adsTotal, rng);

    const times = generateChronologicalDaySeconds(adsChunks.length, settleKey, nowDate, rng);
    let tIdx = 0;
    let running = +Number(startBalance || 0).toFixed(2);
    const txChrono = [];

    // 1. Yesterday's Total Commission
    if (commission > 0) {
      running = +(running + commission).toFixed(2);
      txChrono.push({
        type: 'Send Commission',
        category: 'Income',
        time: times[tIdx++],
        change: fmtChangeAmount(commission),
        balance: running.toFixed(2),
        isIncome: true,
        ledgerKey: `comm_${reportKey}`
      });
    } else {
      tIdx++;
    }

    // 2. Salary based on deposit members
    if (salary > 0) {
      running = +(running + salary).toFixed(2);
      txChrono.push({
        type: 'Bonus Deposit',
        category: 'Income',
        time: times[tIdx++],
        change: fmtChangeAmount(salary),
        balance: running.toFixed(2),
        note: 'daily salary',
        isIncome: true,
        ledgerKey: `salary_${reportKey}`
      });
    } else {
      tIdx++;
    }

    // 3. Single Ads Fund entry per day (10,000 .. 15,000)
    adsChunks.forEach((chunkAmt) => {
      running = +(running + chunkAmt).toFixed(2);
      txChrono.push({
        type: 'Bonus Deposit',
        category: 'Income',
        time: times[tIdx++],
        change: fmtChangeAmount(chunkAmt),
        balance: running.toFixed(2),
        note: 'ads funds',
        isIncome: true,
        ledgerKey: `ads_${reportKey}`
      });
    });

    // 4. Withdrawal leaving random-looking remainder
    const wdAmt = computeWithdrawalLeavingRemainder(running);
    const wdTime = times[tIdx++];
    let withdrawalOrder = null;
    if (wdAmt > 0) {
      running = +(running - wdAmt).toFixed(2);
      txChrono.push({
        type: 'Withdraw',
        category: 'Expense',
        time: wdTime,
        change: fmtChangeAmount(-wdAmt),
        balance: running.toFixed(2),
        isIncome: false,
        ledgerKey: `wd_${reportKey}`
      });
      const todayKey = getCurrentIstDateKey(nowDate || new Date());
      withdrawalOrder = {
        id: makeOrderId(reportKey, rng),
        time: wdTime,
        cash: wdAmt,
        method: rng() > 0.72 ? 'USDT' : 'BankCard',
        status: settleKey === todayKey && rng() > 0.65 ? 'Processing' : 'Completed',
        daysAgo: Math.max(0, diffDaysBetweenKeys(todayKey, settleKey)),
        ledgerKey: `wd_${reportKey}`
      };
    }

    return {
      reportKey,
      settleKey,
      depMembers,
      frCount: earn.direct.firstDepositUsers,
      commission,
      salary,
      adsTotal,
      adsChunks,
      withdrawalAmount: wdAmt,
      endingBalance: running,
      txChrono,
      withdrawalOrder
    };
  }

  function buildFullSeedLedger(nowDate) {
    const refNow = nowDate || new Date();
    const reportDatesDesc = getActiveReportDates(30, getReportBaseDate(refNow));
    const reportDatesAsc = reportDatesDesc.slice().reverse();

    let running = 500.00;
    const chronoRecords = [
      {
        type: 'Deposit',
        category: 'Income',
        time: `${PLATFORM_LAUNCH_KEY} 16:24:18`,
        change: '+500',
        balance: '500.00',
        isIncome: true,
        ledgerKey: `init_dep_${PLATFORM_LAUNCH_KEY}`
      }
    ];
    const wdOrdersAsc = [];
    const settledReportDates = [];

    for (const rk of reportDatesAsc) {
      const dayRes = buildDaySettlement(rk, running, refNow);
      chronoRecords.push(...dayRes.txChrono);
      if (dayRes.withdrawalOrder) wdOrdersAsc.push(dayRes.withdrawalOrder);
      running = dayRes.endingBalance;
      settledReportDates.push(rk);
    }

    return {
      ledgerSchemaVersion: LEDGER_SCHEMA_VERSION,
      settledReportDates,
      balanceRecords: chronoRecords.slice().reverse(),
      withdrawalHistory: wdOrdersAsc.slice().reverse(),
      finalBalance: running
    };
  }

  function recomputeRunningBalances(balanceRecordsDesc, initialBase = 0) {
    const list = Array.isArray(balanceRecordsDesc) ? balanceRecordsDesc.slice() : [];
    let running = +Number(initialBase || 0).toFixed(2);
    const out = new Array(list.length);
    for (let i = list.length - 1; i >= 0; i--) {
      const item = Object.assign({}, list[i]);
      const delta = Number(String(item.change || '0').replace(/,/g, ''));
      if (Number.isFinite(delta)) {
        running = +(running + delta).toFixed(2);
      }
      item.balance = running.toFixed(2);
      out[i] = item;
    }
    return { balanceRecords: out, finalBalance: running };
  }

  function reconcileLedgerState(stateObj, nowDate, opts = {}) {
    if (!stateObj || typeof stateObj !== 'object') return { changed: false, state: stateObj };
    const refNow = nowDate || new Date();
    const forceRebuild = !!opts.forceRebuild;
    const currentSchema = Number(stateObj.ledgerSchemaVersion || 0);

    if (forceRebuild || currentSchema < LEDGER_SCHEMA_VERSION || !Array.isArray(stateObj.settledReportDates)) {
      const rebuilt = buildFullSeedLedger(refNow);
      stateObj.ledgerSchemaVersion = LEDGER_SCHEMA_VERSION;
      stateObj.settledReportDates = rebuilt.settledReportDates;
      stateObj.balanceRecords = rebuilt.balanceRecords;
      stateObj.withdrawalHistory = rebuilt.withdrawalHistory;
      stateObj.user = stateObj.user || {};
      stateObj.user.balance = rebuilt.finalBalance;
      stateObj.user.withdrawable = rebuilt.finalBalance;
      return { changed: true, rebuilt: true, state: stateObj };
    }

    const reportDatesAsc = getActiveReportDates(30, getReportBaseDate(refNow)).reverse();
    const settledSet = new Set(stateObj.settledReportDates || []);
    const existingKeys = new Set(
      (stateObj.balanceRecords || [])
        .map(r => r && r.ledgerKey)
        .filter(Boolean)
    );
    const lastSettled = stateObj.settledReportDates.length
      ? stateObj.settledReportDates[stateObj.settledReportDates.length - 1]
      : '';

    const missingKeys = reportDatesAsc.filter(dk => !settledSet.has(dk) && (!lastSettled || dk > lastSettled));
    if (!missingKeys.length) {
      return { changed: false, state: stateObj };
    }

    stateObj.user = stateObj.user || {};
    let running = Number(stateObj.user.balance || 0);
    if ((!Number.isFinite(running) || running === 0) && Array.isArray(stateObj.balanceRecords) && stateObj.balanceRecords.length) {
      const topBal = Number(String(stateObj.balanceRecords[0].balance || '0').replace(/,/g, ''));
      if (Number.isFinite(topBal)) running = topBal;
    }

    const newRecsDesc = [];
    const newWdsDesc = [];
    for (const dk of missingKeys) {
      if (existingKeys.has(`comm_${dk}`) || existingKeys.has(`salary_${dk}`) || existingKeys.has(`ads_${dk}`) || existingKeys.has(`ads_${dk}_0`)) {
        settledSet.add(dk);
        continue;
      }
      const dayRes = buildDaySettlement(dk, running, refNow);
      newRecsDesc.unshift(...dayRes.txChrono.slice().reverse());
      if (dayRes.withdrawalOrder) {
        newWdsDesc.unshift(dayRes.withdrawalOrder);
      }
      running = dayRes.endingBalance;
      settledSet.add(dk);
    }

    if (newRecsDesc.length) {
      stateObj.balanceRecords = [...newRecsDesc, ...(stateObj.balanceRecords || [])];
    }
    if (newWdsDesc.length) {
      stateObj.withdrawalHistory = [...newWdsDesc, ...(stateObj.withdrawalHistory || [])];
    }
    stateObj.settledReportDates = Array.from(settledSet).sort();
    stateObj.user.balance = running;
    stateObj.user.withdrawable = running;
    return { changed: true, addedDays: missingKeys, state: stateObj };
  }

  function getReportPreviewSummary(reportKey, nowDate) {
    const key = reportKey || getReportDateKey(nowDate || new Date());
    const earn = getDailyEarnStats(key);
    const depMembers = earn.direct.depositUsers + earn.team.depositUsers;
    const depAmount = earn.direct.depositAmountNum + earn.team.depositAmountNum;
    const salary = calculateSalaryFromChart(depMembers, depAmount);
    const frCount = earn.direct.firstDepositUsers;
    const adsTotal = calculateAdsFundTotal(frCount);
    const rng = makeDailyRng('6ECLUB_LEDGER_DAY_' + key);
    const adsChunks = splitAdsFundChunks(adsTotal, rng);
    return {
      reportKey: key,
      settleKey: addDaysToKey(key, 1),
      depMembers,
      depAmount,
      salary,
      frCount,
      adsTotal,
      adsChunks,
      yesterdayCommission: earn.yesterdayCommission
    };
  }

  return {
    LEDGER_SCHEMA_VERSION,
    PLATFORM_LAUNCH_KEY,
    SALARY_CHART,
    ADS_FEE_CHART,
    getCurrentIstDateKey,
    getLocalDateKey,
    addDaysToKey,
    diffDaysBetweenKeys,
    getReportBaseDate,
    getReportDateKey,
    getActiveReportDates,
    makeDailyRng,
    fmtInrMoney,
    fmtChangeAmount,
    getDailyEarnStats,
    getWeeklyEarnStats,
    computeSingleDayOverview,
    calculateSalaryFromChart,
    calculateAdsFundTotal,
    splitAdsFundChunks,
    computeWithdrawalLeavingRemainder,
    buildDaySettlement,
    buildFullSeedLedger,
    recomputeRunningBalances,
    reconcileLedgerState,
    getReportPreviewSummary
  };
});
