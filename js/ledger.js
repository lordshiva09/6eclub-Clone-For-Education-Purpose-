(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.CLUB_LEDGER = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LEDGER_SCHEMA_VERSION = 5;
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
    return '₹' + Number(n || 0).toFixed(2);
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

    // Preserve baseline RNG sequence cleanly
    const baseDirDep = randInt(70, 90);
    const baseDirReg = randInt(Math.max(80, baseDirDep), 110);
    randInt(5000, 9000);
    const baseDirFirst = baseDirDep - randInt(10, 20);

    const baseTeamDep = randInt(20, 40);
    const baseTeamReg = randInt(Math.max(30, baseTeamDep), 50);
    randInt(1000, 2000);
    const baseTeamFirst = baseTeamDep;

    const thisWeek = +(yesterdayCommission * (4.2 + rng() * 2.1)).toFixed(2);
    const totalCommission = +(thisWeek * (2.6 + rng() * 1.4)).toFixed(2);

    // Organic daily regime mix (slow ~22% -> ₹5100 salary, normal ~56% -> ₹8100 salary, peak ~22% -> ₹13000 salary)
    // while strictly maintaining a 30-40 gap between Deposit Users and First Deposit Users.
    const gapRng = makeDailyRng('6ECLUB_OV_DEPGAP_' + key);
    const gRand = (min, max) => min + Math.floor(gapRng() * (max - min + 1));
    const dayRoll = gapRng();
    let gap = gRand(30, 40);

    let dirFirstDep = baseDirFirst;
    let teamFirstDep = baseTeamFirst;
    if (dayRoll < 0.22) {
      // Slow day: total deposits 85..98 (< 100, >= 75) -> Salary Tier 75 (5100)
      gap = Math.min(gap, 36);
      dirFirstDep = gRand(42, 48);
      teamFirstDep = gRand(13, 18);
      if (dirFirstDep + teamFirstDep + gap >= 100) {
        teamFirstDep = Math.max(11, 96 - gap - dirFirstDep);
      }
    } else if (dayRoll > 0.78) {
      // Peak day: total deposits 152..168 (>= 150) -> Salary Tier 150 (13000)
      gap = Math.max(gap, 33);
      dirFirstDep = gRand(73, 83);
      teamFirstDep = Math.max(gRand(41, 49), 152 - gap - dirFirstDep);
    } else {
      // Normal day: total deposits 104..147 (100..149) -> Salary Tier 100 (8100)
      const totFirst = dirFirstDep + teamFirstDep;
      if (totFirst + gap >= 150) {
        teamFirstDep = Math.max(18, 146 - gap - dirFirstDep);
      } else if (totFirst + gap < 102) {
        teamFirstDep = Math.max(20, 105 - gap - dirFirstDep);
      }
    }

    const dirGap = Math.round(gap * 0.65);
    const teamGap = gap - dirGap;
    const dirDepUsers = dirFirstDep + dirGap;
    const teamDepUsers = teamFirstDep + teamGap;
    const totalDepUsers = dirDepUsers + teamDepUsers;

    // Realistic 58%..76% signup-to-deposit conversion rate (Registered > Deposit)
    const dirReg = Math.max(baseDirReg, Math.round(dirDepUsers / (0.62 + gapRng() * 0.14)) + gRand(2, 6));
    const teamReg = Math.max(baseTeamReg, Math.round(teamDepUsers / (0.56 + gapRng() * 0.15)) + gRand(2, 5));

    // Deposit volumes scaled cleanly to qualify for each Salary Chart tier's Minimum Team Deposit
    const perUserAvg = totalDepUsers >= 150
      ? gRand(880, 960)
      : (totalDepUsers <= 108 ? gRand(800, 880) : gRand(760, 840));
    const slowPerUser = gRand(690, 770);
    const effAvg = totalDepUsers < 100 ? slowPerUser : perUserAvg;

    const dirDepAmountVal = dirDepUsers * effAvg + gRand(1400, 4600);
    const teamDepAmountVal = teamDepUsers * (effAvg - gRand(40, 100)) + gRand(700, 2200);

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

  function buildLevelLadderSummary(key, earn) {
    const lvl1Dep = earn.direct.depositUsers + earn.team.depositUsers;
    const lvl1First = earn.direct.firstDepositUsers + earn.team.firstDepositUsers;
    const lvl1Amt = earn.direct.depositAmountNum + earn.team.depositAmountNum;

    const l1Rng = makeDailyRng('6ECLUB_DAILY_OVERVIEW_' + key);
    const l1Rand = (min, max) => min + Math.floor(l1Rng() * (max - min + 1));
    const l1BetRng = makeDailyRng('6ECLUB_OV_BETINC_' + key);

    // Total Bet aligns closely with Yesterday Commission / 0.006 rebate (~7x-9x realistic rollover)
    const commTargetBet = earn.yesterdayCommission / 0.006;
    const l1TotalBet = +Math.max(lvl1Amt * 4.2, commTargetBet * (0.97 + l1Rng() * 0.06)).toFixed(2);
    const l1FirstAmt = Math.min(
      lvl1Amt - 3500,
      Math.max(5000, Math.round(lvl1Amt * (lvl1First / Math.max(1, lvl1Dep)) * (0.95 + l1Rng() * 0.09)))
    );
    const l1BaseBet = lvl1Dep + l1Rand(10, 20);
    const l1BetInc = 20 + Math.floor(l1BetRng() * 16);

    const summaries = {};
    const baseBettorsMap = {};
    summaries[1] = {
      depositNumber: lvl1Dep,
      depositAmount: lvl1Amt,
      numberOfBettors: l1BaseBet + l1BetInc,
      totalBet: l1TotalBet,
      firstDepositCount: lvl1First,
      firstDepositAmount: l1FirstAmt
    };
    baseBettorsMap[1] = l1BaseBet;
    summaries[0] = Object.assign({}, summaries[1]);
    baseBettorsMap[0] = l1BaseBet;

    // Strictly monotonic decreasing Levels 2..6 while preserving 30-40 gap & +20-35 bettors increment
    const stepFrac = { 2: 0.54, 3: 0.68, 4: 0.68, 5: 0.68, 6: 0.66 };
    for (let lv = 2; lv <= 6; lv++) {
      const prev = summaries[lv - 1];
      const prevBase = baseBettorsMap[lv - 1];
      const lr = makeDailyRng('6ECLUB_DAILY_OVERVIEW_' + key + '_L' + lv);
      const lRand = (min, max) => min + Math.floor(lr() * (max - min + 1));
      const bRng = makeDailyRng('6ECLUB_OV_BETINC_' + key + '_L' + lv);

      const minFirstAllowed = Math.max(4, 6 - lv + 4);
      let firstDepositCount = Math.max(minFirstAllowed, Math.round(prev.firstDepositCount * stepFrac[lv]) + lRand(-1, 1));
      firstDepositCount = Math.min(prev.firstDepositCount - 4, firstDepositCount);

      const gap = lRand(30, 40);
      let depositNumber = firstDepositCount + gap;
      if (depositNumber >= prev.depositNumber - 2) {
        depositNumber = Math.max(36, prev.depositNumber - lRand(4, 8));
        firstDepositCount = Math.max(4, depositNumber - lRand(30, 36));
      }

      const scale = lv === 2 ? 0.52 + lr() * 0.08 : 0.68 + lr() * 0.10;
      const depositAmount = Math.min(prev.depositAmount - 2500, Math.max(12000, Math.round(prev.depositAmount * scale)));
      const firstDepositAmount = Math.min(
        Math.min(prev.firstDepositAmount - 2000, depositAmount - 2200),
        Math.max(4000, Math.round(depositAmount * (firstDepositCount / Math.max(1, depositNumber)) * (0.94 + lr() * 0.10)))
      );
      const totalBet = +Math.min(
        +(prev.totalBet * 0.86).toFixed(2),
        Math.max(depositAmount * 4.0, +(depositAmount * (6.2 + lr() * 2.2)).toFixed(2))
      ).toFixed(2);

      let baseBettors = Math.min(prevBase - 3, depositNumber + lRand(10, 18));
      baseBettors = Math.max(depositNumber + 8, baseBettors);
      const betInc = 20 + Math.floor(bRng() * 16);
      const numberOfBettors = Math.min(prev.numberOfBettors - 3, baseBettors + betInc);

      summaries[lv] = {
        depositNumber,
        depositAmount,
        numberOfBettors,
        totalBet,
        firstDepositCount,
        firstDepositAmount
      };
      baseBettorsMap[lv] = baseBettors;
    }

    return { summaries, baseBettorsMap };
  }

  function computeSingleDayOverview(key, levelFilter) {
    const lvl = Math.max(0, Math.min(6, Number(levelFilter || 0)));
    const earn = getDailyEarnStats(key);
    const { summaries, baseBettorsMap } = buildLevelLadderSummary(key, earn);
    const summary = summaries[lvl] || summaries[0];
    const baseBettors = baseBettorsMap[lvl] != null ? baseBettorsMap[lvl] : baseBettorsMap[0];

    const rng = makeDailyRng('6ECLUB_DAILY_CARDS_' + key + '_L' + lvl);
    const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));

    const uidPrefixes = lvl >= 1
      ? ['15', '16', '17', '18', '19']
      : ['14', '15', '16', '17', '18', '19'];
    const cardCount = lvl >= 2 ? (lvl <= 3 ? 8 : 6) : 12;
    const smallPresets = [200, 300, 400, 500, 500, 600, 750, 800, 900];
    const medPresets = [1000, 1200, 1500, 1800, 2000, 2400];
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
      if (roll < 0.56) {
        deposit = rng() < 0.65 ? smallPresets[randInt(0, smallPresets.length - 1)] : randInt(250, 890);
      } else if (roll < 0.86) {
        deposit = rng() < 0.6 ? medPresets[randInt(0, medPresets.length - 1)] : randInt(1050, 2350);
      } else {
        deposit = randInt(2500, 4800);
      }
      const bet = +(deposit * (4.6 + rng() * 4.8)).toFixed(2);
      const commission = +(bet * 0.006).toFixed(2);
      const recLevel = lvl >= 1 ? lvl : (idx < 7 ? 1 : (idx < 10 ? 2 : 3));
      return { uid, level: recLevel, deposit, bet, commission, firstDeposit: idx % 4 !== 0, time: key };
    });

    const invitees = records.map(r => ({ uid: r.uid, level: r.level, joinedAt: key, firstDeposit: r.deposit }));
    const pendingCount = lvl >= 2 ? 3 : 5;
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
      // Snap ceiling to fixed hour/quarter boundary so Local & Cloudflare settlements produce identical deterministic timestamps
      const stableCeiling = Math.max(
        rawSecs.length * 65,
        Math.floor(Math.max(300, nowSecOfDay - 120) / 900) * 900 - randInt(17, 163)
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
