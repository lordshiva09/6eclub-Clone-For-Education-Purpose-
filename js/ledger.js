(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.CLUB_LEDGER = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LEDGER_SCHEMA_VERSION = 8;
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

  function buildDailyModel(key) {
    const rng = makeDailyRng('6ECLUB_DAILY_MODEL_' + key);
    const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));

    // Organic daily intensity regime (~22% slow -> 3100 salary, ~56% normal -> 5100 salary, ~22% peak -> 8100 salary)
    const dayRoll = rng();
    let allDep, gap;
    if (dayRoll < 0.22) {
      allDep = randInt(89, 98);
      gap = randInt(30, 34);
    } else if (dayRoll > 0.78) {
      allDep = randInt(158, 174);
      gap = randInt(33, 40);
    } else {
      allDep = randInt(114, 145);
      gap = randInt(30, 40);
    }
    const allFirst = allDep - gap;

    // Allocate Levels 2..6 (Team pyramid) first, then Level 1 (Direct) = remainder so L1 > L2 > L3 > L4 > L5 > L6
    // AND Level 1 FR sits organically on the Ads Fee Chart (48-72 FR -> ₹10000-₹15000)
    let fr2, fr3, fr4, fr5, fr6;
    let ex2, ex3, ex4, ex5, ex6;
    if (allDep < 100) {
      fr6 = 1; fr5 = 2; fr4 = 3; fr3 = 4; fr2 = randInt(5, 6);
      ex6 = 1; ex5 = 1; ex4 = 2; ex3 = randInt(2, 3); ex2 = randInt(4, 5);
    } else if (allDep >= 150) {
      fr6 = randInt(4, 5); fr5 = fr6 + randInt(2, 3); fr4 = fr5 + randInt(3, 4);
      fr3 = fr4 + randInt(3, 5); fr2 = fr3 + randInt(5, 7);
      ex6 = randInt(1, 2); ex5 = ex6 + 1; ex4 = ex5 + 1; ex3 = ex4 + 1; ex2 = ex3 + randInt(1, 2);
      const curTeamFr = fr2 + fr3 + fr4 + fr5 + fr6;
      if (allFirst - curTeamFr > 72) {
        const shift = Math.min(6, (allFirst - curTeamFr) - 70);
        fr2 += Math.ceil(shift * 0.5);
        fr3 += Math.floor(shift * 0.5);
      }
    } else {
      fr6 = randInt(2, 3); fr5 = fr6 + randInt(1, 2); fr4 = fr5 + randInt(2, 3);
      fr3 = fr4 + randInt(2, 4); fr2 = fr3 + randInt(4, 5);
      ex6 = 1; ex5 = randInt(1, 2); ex4 = ex5 + 1; ex3 = ex4 + 1; ex2 = ex3 + randInt(1, 2);
      const curTeamFr = fr2 + fr3 + fr4 + fr5 + fr6;
      if (allFirst - curTeamFr > 66) {
        const shift = (allFirst - curTeamFr) - randInt(60, 65);
        fr2 += Math.ceil(shift * 0.45);
        fr3 += Math.floor(shift * 0.35);
        fr4 += shift - Math.ceil(shift * 0.45) - Math.floor(shift * 0.35);
      } else if (allFirst - curTeamFr < 53 && fr2 > 8) {
        fr2 = Math.max(fr3 + 2, fr2 - 2);
      }
    }

    const firstByLv = {
      1: allFirst - (fr2 + fr3 + fr4 + fr5 + fr6),
      2: fr2, 3: fr3, 4: fr4, 5: fr5, 6: fr6
    };
    const depByLv = {
      2: fr2 + ex2,
      3: fr3 + ex3,
      4: fr4 + ex4,
      5: fr5 + ex5,
      6: fr6 + ex6
    };
    depByLv[1] = allDep - (depByLv[2] + depByLv[3] + depByLv[4] + depByLv[5] + depByLv[6]);

    // Scale per-deposit amount cleanly around ~₹485-₹525/member so every Salary tier clears its minTeamDeposit reliably
    const effAvg = allDep >= 150
      ? randInt(508, 532)
      : (allDep < 120 ? randInt(495, 520) : randInt(480, 515));

    const depAmtByLv = {};
    const firstAmtByLv = {};
    const bettorsByLv = {};
    const baseBettorsByLv = {};
    const totalBetByLv = {};

    for (let lv = 6; lv >= 1; lv--) {
      const cnt = depByLv[lv];
      const fr = firstByLv[lv];
      const lvAvg = lv === 1 ? effAvg + randInt(-14, 18) : Math.max(440, effAvg - lv * randInt(4, 9));
      let dAmt = Math.round(cnt * lvAvg) + (lv === 1 ? randInt(-250, 450) : randInt(-100, 220));
      if (dAmt < cnt * 320) dAmt = cnt * 350;
      if (lv < 6 && dAmt <= depAmtByLv[lv + 1]) {
        dAmt = depAmtByLv[lv + 1] + randInt(300, 800);
      }
      depAmtByLv[lv] = dAmt;

      let fAmt = Math.round(dAmt * (fr / Math.max(1, cnt)) * (0.94 + rng() * 0.08));
      fAmt = Math.min(dAmt - Math.max(150, (cnt - fr) * 200), Math.max(fr * 250, fAmt));
      if (lv < 6 && fAmt <= firstAmtByLv[lv + 1]) {
        fAmt = firstAmtByLv[lv + 1] + randInt(250, 700);
      }
      firstAmtByLv[lv] = Math.min(dAmt - 100, fAmt);

      const extraBet = lv === 1 ? randInt(14, 26) : Math.max(1, Math.round(cnt * 0.28) + randInt(1, 3));
      let bCnt = cnt + extraBet;
      if (lv < 6 && bCnt <= bettorsByLv[lv + 1]) {
        bCnt = bettorsByLv[lv + 1] + randInt(2, 5);
      }
      bettorsByLv[lv] = bCnt;
      baseBettorsByLv[lv] = cnt + Math.max(1, Math.round(extraBet * 0.45));
    }

    // Ensure total deposit cleanly satisfies Tier 75 (55000 -> 5100) or Tier 100 (80000 -> 8100) without borderline misses
    const rawTotalDepAmt = [1, 2, 3, 4, 5, 6].reduce((s, lv) => s + depAmtByLv[lv], 0);
    if (allDep >= 150 && rawTotalDepAmt < 80800) {
      const topUp = 81200 - rawTotalDepAmt + randInt(0, 900);
      depAmtByLv[1] += topUp;
      firstAmtByLv[1] += Math.round(topUp * 0.72);
    } else if (allDep >= 100 && allDep < 150 && rawTotalDepAmt < 55800) {
      const topUp = 56400 - rawTotalDepAmt + randInt(0, 600);
      depAmtByLv[1] += topUp;
      firstAmtByLv[1] += Math.round(topUp * 0.72);
    } else if (allDep >= 100 && allDep < 150 && rawTotalDepAmt >= 79500) {
      const trim = rawTotalDepAmt - 77800;
      depAmtByLv[1] -= trim;
      firstAmtByLv[1] = Math.min(depAmtByLv[1] - 300, firstAmtByLv[1] - Math.round(trim * 0.7));
    }

    // Target yesterday's commission strictly in ₹1500-₹2700 scaled with activity, at exact 0.6% of All Total Bet
    const targetComm = allDep < 100
      ? +(randInt(1540, 1840) + randInt(0, 99) / 100).toFixed(2)
      : (allDep >= 150
        ? +(randInt(2220, 2640) + randInt(0, 99) / 100).toFixed(2)
        : +(randInt(1820, 2280) + randInt(0, 99) / 100).toFixed(2));
    const targetTotalBet = +(targetComm / 0.006).toFixed(2);

    const rawBets = {};
    let rawBetSum = 0;
    for (let lv = 6; lv >= 1; lv--) {
      const weight = depAmtByLv[lv] * (lv === 1 ? 1.08 + rng() * 0.12 : 0.92 + rng() * 0.16);
      rawBets[lv] = weight;
      rawBetSum += weight;
    }
    let betAccum = 0;
    for (let lv = 6; lv >= 2; lv--) {
      let lvBet = +(targetTotalBet * (rawBets[lv] / rawBetSum)).toFixed(2);
      if (lv < 6 && lvBet <= totalBetByLv[lv + 1]) {
        lvBet = +(totalBetByLv[lv + 1] + randInt(1200, 3500)).toFixed(2);
      }
      totalBetByLv[lv] = lvBet;
      betAccum = +(betAccum + lvBet).toFixed(2);
    }
    totalBetByLv[1] = +(targetTotalBet - betAccum).toFixed(2);

    const levels = {};
    const allSum = {
      depositNumber: 0,
      depositAmount: 0,
      numberOfBettors: 0,
      totalBet: 0,
      firstDepositCount: 0,
      firstDepositAmount: 0
    };
    let baseBettorsAll = 0;

    for (let lv = 1; lv <= 6; lv++) {
      levels[lv] = {
        depositNumber: depByLv[lv],
        depositAmount: depAmtByLv[lv],
        numberOfBettors: bettorsByLv[lv],
        totalBet: totalBetByLv[lv],
        firstDepositCount: firstByLv[lv],
        firstDepositAmount: firstAmtByLv[lv]
      };
      allSum.depositNumber += depByLv[lv];
      allSum.depositAmount += depAmtByLv[lv];
      allSum.numberOfBettors += bettorsByLv[lv];
      allSum.totalBet = +(allSum.totalBet + totalBetByLv[lv]).toFixed(2);
      allSum.firstDepositCount += firstByLv[lv];
      allSum.firstDepositAmount += firstAmtByLv[lv];
      baseBettorsAll += baseBettorsByLv[lv];
    }
    levels[0] = allSum;
    baseBettorsByLv[0] = baseBettorsAll;

    // Exact 0.6% affiliate rebate commission tied directly to All.totalBet
    const yesterdayCommission = +(allSum.totalBet * 0.006).toFixed(2);
    const thisWeek = +(yesterdayCommission * (4.4 + rng() * 2.2)).toFixed(2);
    const totalCommission = +(thisWeek * (2.6 + rng() * 1.4)).toFixed(2);

    // Direct = Level 1, Team = sum(Level 2..6), All = Direct + Team
    const dirDepUsers = levels[1].depositNumber;
    const dirFirstDep = levels[1].firstDepositCount;
    const dirDepAmountVal = levels[1].depositAmount;
    const teamDepUsers = allSum.depositNumber - dirDepUsers;
    const teamFirstDep = allSum.firstDepositCount - dirFirstDep;
    const teamDepAmountVal = allSum.depositAmount - dirDepAmountVal;

    // Realistic 58%..75% signup-to-deposit conversion ratio
    const dirReg = Math.round(dirDepUsers / (0.61 + rng() * 0.14)) + randInt(1, 4);
    const teamReg = Math.round(teamDepUsers / (0.57 + rng() * 0.15)) + randInt(1, 4);

    return {
      dateKey: key,
      levels,
      baseBettorsByLv,
      earn: {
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
      }
    };
  }

  function getDailyEarnStats(dateKey) {
    return buildDailyModel(dateKey || getReportDateKey()).earn;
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
    const lvl = Math.max(0, Math.min(6, Number(levelFilter || 0)));
    const model = buildDailyModel(key);
    const summary = model.levels[lvl] || model.levels[0];
    const baseBettors = model.baseBettorsByLv[lvl] != null ? model.baseBettorsByLv[lvl] : model.baseBettorsByLv[0];

    const rng = makeDailyRng('6ECLUB_DAILY_CARDS_' + key + '_L' + lvl);
    const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));

    const uidPrefixes = lvl >= 1
      ? ['15', '16', '17', '18', '19']
      : ['14', '15', '16', '17', '18', '19'];
    const targetCards = lvl === 0 ? 12 : (lvl === 1 ? 10 : (lvl === 2 ? 8 : 6));
    const cardCount = Math.min(summary.depositNumber, targetCards);
    const smallPresets = [200, 300, 400, 500, 500, 550, 600, 650];
    const medPresets = [700, 800, 900, 1000, 1100];
    const usedUids = new Set();

    const records = Array.from({ length: cardCount }, (_, idx) => {
      let uid = '';
      do {
        const pre = uidPrefixes[randInt(0, uidPrefixes.length - 1)];
        uid = pre + String(randInt(1000, 9999));
      } while (usedUids.has(uid));
      usedUids.add(uid);

      const roll = rng();
      let deposit;
      if (roll < 0.74) {
        deposit = rng() < 0.7 ? smallPresets[randInt(0, smallPresets.length - 1)] : randInt(220, 640);
      } else if (roll < 0.94) {
        deposit = rng() < 0.65 ? medPresets[randInt(0, medPresets.length - 1)] : randInt(680, 1180);
      } else {
        deposit = randInt(1200, 1800);
      }
      const bet = +(deposit * (4.3 + rng() * 2.1)).toFixed(2);
      const commission = +(bet * 0.006).toFixed(2);
      const recLevel = lvl >= 1 ? lvl : (idx < 7 ? 1 : (idx < 10 ? 2 : 3));
      return { uid, level: recLevel, deposit, bet, commission, firstDeposit: idx % 4 !== 0, time: key };
    });

    const invitees = records.map(r => ({ uid: r.uid, level: r.level, joinedAt: key, firstDeposit: r.deposit }));
    const pendingCount = lvl >= 2 ? 2 : 5;
    for (let j = 0; j < pendingCount; j++) {
      let pUid = '';
      do {
        const pre = uidPrefixes[randInt(0, uidPrefixes.length - 1)];
        pUid = pre + String(randInt(1000, 9999));
      } while (usedUids.has(pUid));
      usedUids.add(pUid);
      invitees.push({ uid: pUid, level: lvl >= 1 ? lvl : (j < 3 ? 1 : 2), joinedAt: key, firstDeposit: 0 });
    }

    return {
      dateKey: key,
      baseBettors,
      summary,
      records,
      invitees
    };
  }

  // Requirement 1: Salary Calculation Based on Deposit Members (Salary Chart)
  function calculateSalaryFromChart(depositMembers, teamDepositAmount) {
    const count = Number(depositMembers || 0);
    const vol = teamDepositAmount == null ? null : Number(teamDepositAmount);
    if (count < 5 || (vol != null && vol < 2500)) return 0;
    let salary = 0;
    for (const tier of SALARY_CHART) {
      if (count >= tier.depositNumber && (vol == null || vol >= tier.minTeamDeposit)) {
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
      // Snap ceiling to fixed 2-hour window (or 15-min window in 00:00-02:00) so Local & Cloudflare match to the second
      const bucketSecs = nowSecOfDay >= 7200 ? 7200 : 900;
      const stableCeiling = Math.max(
        rawSecs.length * 65,
        Math.floor(Math.max(300, nowSecOfDay - 60) / bucketSecs) * bucketSecs - randInt(17, 163)
      );
      if (rawSecs[rawSecs.length - 1] > stableCeiling) {
        // Keep already-elapsed natural events untouched; only compact future events cleanly below stableCeiling
        let pastCount = 0;
        while (pastCount < rawSecs.length && rawSecs[pastCount] <= stableCeiling - (rawSecs.length - 1 - pastCount) * 65) {
          pastCount++;
        }
        const out = rawSecs.slice();
        if (pastCount === 0) {
          const spanStart = Math.min(820, Math.max(45, Math.floor(stableCeiling * 0.04)) + randInt(7, 49));
          let prev = -1;
          for (let idx = 0; idx < out.length; idx++) {
            const frac = (rawSecs[idx] - rawSecs[0]) / Math.max(1, rawSecs[out.length - 1] - rawSecs[0]);
            let scaled = Math.round(spanStart + frac * (stableCeiling - spanStart));
            const minStep = idx === 0 ? 0 : Math.max(63, Math.floor((stableCeiling - prev) / Math.max(1, out.length - idx + 1)));
            if (scaled <= prev + 59) scaled = prev + minStep;
            scaled = Math.min(stableCeiling - (out.length - 1 - idx) * 60, scaled);
            prev = scaled;
            out[idx] = scaled;
          }
        } else {
          let prev = out[pastCount - 1];
          const remaining = out.length - pastCount;
          const step = Math.max(65, Math.floor((stableCeiling - prev) / (remaining + 1)));
          for (let idx = pastCount; idx < out.length; idx++) {
            const maxAllowed = stableCeiling - (out.length - 1 - idx) * 65;
            out[idx] = Math.min(maxAllowed, prev + Math.max(65, step - randInt(0, Math.min(180, Math.floor(step * 0.25)))));
            prev = out[idx];
          }
        }
        return out.map(s => formatSecToTimeStr(settleKey, s));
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
