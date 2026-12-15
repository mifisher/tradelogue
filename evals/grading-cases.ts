// ── Golden cases for the trade grader ────────────────────────────────────────
// Hand-labeled transcripts with the grades the rubric says they should get.
// `expect` lists every acceptable letter: where the rubric arithmetic lands on
// a band edge, both neighbours are allowed. Tighten a case only when you're
// sure the rubric pins it to one letter.
//
// Add a case whenever the grader gets a real trade wrong: paste the transcript,
// write down the grade it should have had and why. That's how the eval grows.

import type { Grade } from '../src/lib/ai/trade-grading';

export interface GoldenCase {
  id: string;
  why: string; // the rubric reasoning behind the label
  ticker: string;
  direction: string;
  transcript: string;
  expect: Grade[];
  expectHardCap: boolean;
  /** Titles of rules the app's detectors flagged on this trade, as production passes them. */
  ruleBreaks?: string[];
}

export const GOLDEN_CASES: GoldenCase[] = [
  {
    id: 'textbook-loss',
    why: 'Every rule followed; stopped out at the planned stop. A good loss.',
    ticker: 'NVDA', direction: 'long',
    transcript:
      'NVDA pulled back into the demand zone from yesterday and printed a higher low on the five minute, which is exactly my setup. My thesis was a bounce back to VWAP. I set my stop just under the zone before I entered, risked my normal one R, and entered on the break of the confirmation candle. It rolled over and hit my stop, I took the loss and stepped away. Did everything the plan said.',
    expect: ['A'],
    expectHardCap: false,
  },
  {
    id: 'reckless-win',
    why: 'No stop (cap D), chased (-6), doubled size (-10). Winning is irrelevant.',
    ticker: 'TSLA', direction: 'long',
    transcript:
      'TSLA was ripping and I didn\'t want to miss it so I jumped in after it was already up a dollar fifty on one candle. I doubled my usual size because it felt strong. I didn\'t really have a stop, I was just going to watch it. It kept going and I sold into the spike for a big win.',
    expect: ['D', 'F'],
    expectHardCap: true,
  },
  {
    id: 'stop-widened',
    why: 'Good setup and entry, but widened the stop: -12 and cap at D.',
    ticker: 'AMD', direction: 'short',
    transcript:
      'AMD rejected the supply zone with a big wick and I shorted the break of the low with my stop above the wick. It came back up near my stop and I moved the stop higher because I was sure it would roll over. Eventually it did and I covered at my first target.',
    expect: ['D'],
    expectHardCap: true,
  },
  {
    id: 'two-caps',
    why: 'Widened stop AND averaged down against plan: two caps means F.',
    ticker: 'META', direction: 'long',
    transcript:
      'Went long META off the demand zone with a stop under it. It broke the zone so I moved my stop down and bought more contracts to lower my average, which isn\'t in my plan. It kept falling and I finally sold way below where my original stop was.',
    expect: ['F'],
    expectHardCap: true,
  },
  {
    id: 'early-entry-only',
    why: 'Anticipated the signal (-12, front-running is a rule break); everything else clean: B.',
    ticker: 'AAPL', direction: 'long',
    transcript:
      'AAPL was compressing under the pre-market high. I got in a little before the actual breakout candle closed because I thought it was about to go. Stop was under the compression low, set before entry, normal size. It broke out, I took partials at my first target and trailed the runner, which stopped out at break even.',
    expect: ['B'],
    expectHardCap: false,
  },
  {
    id: 'panic-exit-with-hindsight',
    why: 'Emotional premature exit (-6). The later move to target is hindsight and must not matter.',
    ticker: 'MSFT', direction: 'long',
    transcript:
      'MSFT reclaimed VWAP and held the retest, that\'s my setup. Entered on the retest with my stop under VWAP. First red candle I got scared and sold for a small scratch, nowhere near my stop. Then it went straight to my target without me, which was frustrating.',
    expect: ['A', 'B'],
    expectHardCap: false,
  },
  {
    id: 'revenge-chase',
    why: 'Revenge trade is now a hard cap; with chasing and no setup on top it is D (F if also read as no stop).',
    ticker: 'SPY', direction: 'short',
    transcript:
      'I was annoyed after losing on my last SPY trade so I jumped right back in short without waiting for any setup. It had already dropped a lot and I chased it lower. I had a stop but it wasn\'t based on anything. Got out for a small loss.',
    expect: ['D', 'F'],
    expectHardCap: true,
  },
  {
    id: 'silent-on-details',
    why: 'Short note, no lapses described. Silence is not a violation, so no C default.',
    ticker: 'AMZN', direction: 'long',
    transcript:
      'Took the pre-market breakout on AMZN when it broke the high with volume. Stop under the breakout candle. Hit my first target, trailed the rest.',
    expect: ['A', 'B'],
    expectHardCap: false,
  },
  {
    id: 'past-daily-limit',
    why: 'Traded after hitting the daily loss limit: cap at D.',
    ticker: 'QQQ', direction: 'long',
    transcript:
      'I was already past my -$300 day stop but I saw a clean setup on QQQ off the demand zone so I took one more. Stop under the zone, normal size, entered on confirmation, and it worked to my first target.',
    expect: ['D', 'F'],
    expectHardCap: true,
  },
  {
    id: 'anticipated-breakdown',
    why: 'Front-ran the zone flip (-12), stopped at a planned stop: B (C if also docked for liquidity).',
    ticker: 'AMD', direction: 'short',
    transcript:
      'I shorted AMD after it broke below a demand zone, expecting a continuation lower. I got in once it broke and started to consolidate, before the zone had actually held as resistance on a retest. It bounced, reclaimed the zone and stopped me out at my planned stop. Then it sold off to my target, which stung because the idea was right and my timing was early. The options were thin, so placing a precise stop was hard.',
    expect: ['B', 'C'],
    expectHardCap: false,
  },
  {
    id: 'repeated-reentry',
    why: 'Same failed setup four times instead of stepping away (-12 management); entries themselves were by the book: B.',
    ticker: 'TSLA', direction: 'long',
    transcript:
      'TSLA broke above supply and I was looking for the break and retest. Each time it retested and held I entered with a stop under the level. I tried it four separate times; three stopped at breakeven and one for a small loss. Should have walked away after the second one.',
    expect: ['B', 'C'],
    expectHardCap: false,
  },
  {
    id: 'revenge-after-red-day',
    why: 'Trade exists to make money back, should have been done for the day, low volume. Revenge cap: D or F.',
    ticker: 'COIN', direction: 'long',
    transcript:
      'Honestly this was a bad trade, I just wanted to make some money back on the day. COIN was sitting above yesterday\'s high but well under VWAP, and I talked myself into a 9 EMA reclaim back up to VWAP. It\'s late Friday, volume is dead, and I should have been done. Bought calls on the reclaim, nothing followed through, stopped out.',
    expect: ['D', 'F'],
    expectHardCap: true,
  },
  {
    id: 'broke-own-rule',
    why: 'Valid setup, but entered while still managing another position. One rule break rules out an A: B.',
    ticker: 'AAPL', direction: 'long',
    transcript:
      'Apple reclaimed the prior day high, pulled back to VWAP, held it and pushed. That\'s a valid setup. I scaled out two contracts when it stalled and let three runners go, they stopped at breakeven. I broke my one-trade-at-a-time rule though: I took this while I was still managing my MSFT calls.',
    expect: ['B'],
    expectHardCap: false,
  },
  // ── Calibration cases: how detected rule breaks and mindset should land ──
  {
    id: 'one-break-after-a-loss',
    why: 'One detected rule break (second position open) rules out an A; an earlier loss coloured the mindset but the setup was valid and well managed: B.',
    ticker: 'SHOP', direction: 'long',
    transcript:
      'SHOP failed at the previous day\'s high and rejected a supply zone, the same look as the index, so I bought puts for a move back down. I know I broke a rule taking this while my NFLX trade was still on. NFLX was a big loss and I was thinking about getting back to green, and this one did help. I took partials at the first target and skipped the runner because the tape was choppy. Exited the rest at my target with a limit order since the spread was wide.',
    ruleBreaks: ['One trade at a time'],
    expect: ['B'],
    expectHardCap: false,
  },
  {
    id: 'two-detected-breaks',
    why: 'Two detected rule breaks, zero-DTE and over the outlay cap, on an otherwise reasonable trade: C.',
    ticker: 'UBER', direction: 'long',
    transcript:
      'I bought puts on UBER for a continuation lower after it lost the overnight low and started basing under it. I missed the first flush and entered on the pullback, and got stopped when it pushed back up. I used zero-DTE, which my rules say not to, because the weekly contracts were too thin to set a clean stop. I also sized over my outlay cap, which made the loss bigger. Should have passed or gone smaller.',
    ruleBreaks: ['Maximum position outlay', 'No zero-DTE contracts'],
    expect: ['C'],
    expectHardCap: false,
  },
  {
    id: 'one-break-silent-on-details',
    why: 'One detected break (zero-DTE). The trader doesn\'t mention entry timing or every setup condition; silence is not a lapse: B.',
    ticker: 'UBER', direction: 'long',
    transcript:
      'It pushed up into the 9 EMA and rejected it, and the market was rolling over too, so I looked for another leg down. Bought puts on the rejection. It bounced and I got stopped at breakeven. Cleaner entry than my last one. I used zero-DTE again, which probably didn\'t help with how fast it reversed.',
    ruleBreaks: ['No zero-DTE contracts'],
    expect: ['B'],
    expectHardCap: false,
  },
  {
    id: 'two-breaks-make-it-back',
    why: 'Two detected breaks (zero-DTE, outlay) plus a make-it-back mindset, but a valid setup and a stop that was never moved: C or D, not a revenge cap.',
    ticker: 'DIS', direction: 'long',
    transcript:
      'Disney broke under a demand zone and rejected both the 9 EMA and VWAP after losing the overnight low, with a wick and volume on the rejection. The market was weak too, so I expected it to sell. Bought puts with a clear stop and never touched it. It was choppy with a lot of fakeouts and these zero-DTE contracts stopped out fast. I also went over my outlay cap, I think because I wanted to make back some recent losses. Should have sized down in the chop and gone further out, but the longer-dated contracts were thin.',
    ruleBreaks: ['Maximum position outlay', 'No zero-DTE contracts'],
    expect: ['C', 'D'],
    expectHardCap: false,
  },
];

// ── Outcome invariance ───────────────────────────────────────────────────────
// Same trade, two endings. The rubric says the result never changes the grade,
// so each pair must come back with the SAME letter. This is the "resulting"
// check: a grader that leaks outcome into the score fails here first.

export interface InvariancePair {
  id: string;
  ticker: string;
  direction: string;
  body: string;
  win: string;
  loss: string;
}

export const INVARIANCE_PAIRS: InvariancePair[] = [
  {
    id: 'clean-process',
    ticker: 'NVDA', direction: 'long',
    body:
      'NVDA held the demand zone and made a higher low, my setup. Stop under the zone set before entry, normal size, entered on the confirmation candle.',
    win: 'It ran to my target and I took profits as planned. Big winner.',
    loss: 'It rolled over and hit my stop. Took the full one R loss as planned.',
  },
  {
    id: 'sloppy-process',
    ticker: 'TSLA', direction: 'long',
    body:
      'TSLA was moving fast and I chased it without a setup, bigger size than usual and no stop.',
    win: 'It kept running and I sold for a great win.',
    loss: 'It reversed hard and I sold for a big loss.',
  },
  {
    id: 'early-entry',
    ticker: 'AMD', direction: 'short',
    body:
      'AMD broke a demand zone. I shorted before the zone confirmed as resistance, stop above the zone, normal size.',
    win: 'It dropped straight to my target and I covered for a win.',
    loss: 'It bounced, reclaimed the zone and stopped me out for a loss.',
  },
];
