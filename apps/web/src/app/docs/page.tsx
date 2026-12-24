import Link from 'next/link';
import { inkMainnetAddresses as ink } from '@krakink/shared';
import { CrownMark } from '@/components/brand/Crown';
import { CrownFact } from '@/components/CrownFacts';
import { Icon } from '@/components/Icons';
import { BrandLogo, type LogoName } from '@/components/Logos';
import { deployment, IS_FORK } from '@/lib/net';

export const metadata = { title: 'Docs' };

const TOC = [
  ['overview', 'Overview'],
  ['launch', 'Launching a coin'],
  ['modes', 'Curve or Direct'],
  ['direct', 'Direct launches'],
  ['curve', 'The curve'],
  ['fees', 'Fees'],
  ['crown', 'The crown'],
  ['staking', 'Staking'],
  ['reserve', 'The reserve'],
  ['gas', 'Paying with ETH'],
  ['risks', 'Risks'],
  ['contracts', 'Contracts'],
] as const;

const EXTERNAL: [string, string, LogoName][] = [
  ['USDC', ink.tokens.USDC.address, 'usdc'],
  ['Uniswap v4 PoolManager', ink.uniswapV4.poolManager.address, 'uniswap'],
  ['Uniswap Universal Router', ink.uniswapV4.universalRouter.address, 'uniswap'],
  ['Permit2', ink.uniswapV4.permit2.address, 'uniswap'],
  ['Tydro pool', ink.tydro.pool.address, 'tydro'],
];

const EXPLORER = 'https://explorer.inkonchain.com/address/';

/** INKING's own contracts, when a deployment exists for the network this app runs on. */
const OURS: [string, string][] = deployment.chainId
  ? [
      ['Factory (Curve launches)', deployment.factory],
      ...(deployment.direct2
        ? ([
            ['Direct launcher ($3K / $5K / $10K openings)', deployment.direct2.directLauncher],
            ['Uniswap v4 hook for those Direct coins', deployment.direct2.hook],
            ['Staking for those Direct coins', deployment.direct2.stake],
          ] as [string, string][])
        : []),
      ['Curve template', deployment.curveImplementation],
      [deployment.direct2 ? 'Uniswap v4 hook (crowned coins and the first Direct coins)' : 'Uniswap v4 hook', deployment.hook],
      [deployment.direct2 ? 'Staking (crowned coins and the first Direct coins)' : 'Staking', deployment.stake],
      ['Migrator (moves a crowned coin to Uniswap)', deployment.migrator],
      ...(deployment.directLauncher
        ? ([[deployment.direct2 ? 'First Direct launcher (2026-12-22 to 12-24, $10K / $15K / $25K)' : 'Direct launcher', deployment.directLauncher]] as [string, string][])
        : []),
    ]
  : [];

export default function DocsPage() {
  return (
    <div className="page wrap docs">
      <aside className="docs-nav" aria-label="On this page">
        <span className="micro">Docs</span>
        {TOC.map(([id, label]) => (
          <a key={id} href={`#${id}`}>
            {label}
          </a>
        ))}
      </aside>

      <article className="docs-body">
        <section id="overview">
          <span className="eyebrow">
            <CrownMark /> How INKING works
          </span>
          <h1>A launchpad that pays creators on every trade</h1>
          <p className="lead">
            INKING is a coin launchpad on Ink. A coin trades from the moment it exists, either on a price curve backed by USDC or straight in a Uniswap v4 pool. Every buy and every sell pays 3% in USDC. Half of that goes to whoever launched the coin, from the very first trade.
          </p>
          <div className="docs-cards">
            <div>
              <strong>For creators</strong>
              <p>Launch for $0, earn 1.5% of all volume and 20% of reserve interest.</p>
            </div>
            <div>
              <strong>For traders</strong>
              <p>One fixed 3% fee on every trade, prices in USDC, liquidity that can never be pulled. Pay with USDC or ETH.</p>
            </div>
            <div>
              <strong>For holders</strong>
              <p>Stake crowned coins and Direct coins, and share 0.5% of every swap.</p>
            </div>
          </div>
        </section>

        <section id="launch">
          <h2>Launching a coin</h2>
          <p>Pick how the market opens (Curve or Direct), a name, a ticker and a picture, then sign once. That one transaction creates the coin and opens its market. There is no launch fee.</p>
          <ul>
            <li>Supply is fixed at 1,000,000,000. Nobody can mint more.</li>
            <li>Curve: 800,000,000 are sold on the curve and 200,000,000 are kept for the Uniswap pool at the crown.</li>
            <li>Direct: all 1,000,000,000 go into the Uniswap pool at launch.</li>
            <li>You may buy your own coin in the same transaction, up to 5% of the supply (50,000,000). It pays the same 3% as every other buy.</li>
            <li>Name, ticker and picture cannot change after launch.</li>
          </ul>
          <Link href="/launch" className="btn primary">
            <Icon name="plus" size={15} />
            Launch a coin
          </Link>
        </section>

        <section id="modes">
          <h2>Curve or Direct</h2>
          <p>Every launch picks how its market opens. Both pay the creator 1.5% of every trade in USDC, and both end in a Uniswap v4 pool whose liquidity is locked for good.</p>
          <table className="tbl docs-tbl">
            <tbody>
              <tr>
                <td>Curve</td>
                <td>
                  Trades on the INKING curve first, from about <CrownFact what="startMcap" /> market cap. The USDC behind the curve earns interest in Tydro. At{' '}
                  <CrownFact what="target" /> raised the coin is crowned and its liquidity moves to Uniswap v4; staking opens then.
                </td>
              </tr>
              <tr>
                <td>Direct</td>
                <td>
                  The whole supply goes straight into a Uniswap v4 pool at an opening market cap of $3K, $5K or $10K. It trades in any Uniswap app from the first
                  block and staking is open from day one. There is no curve reserve, so no Tydro interest.
                </td>
              </tr>
            </tbody>
          </table>
          <p>Curve suits a coin that wants to build up step by step and earn interest on its reserve. Direct suits a coin that wants to be on Uniswap, in wallets and in aggregators from the first block.</p>
        </section>

        <section id="direct">
          <h2>Direct launches</h2>
          <p>
            A Direct launch puts the whole supply into one TOKEN / USDC pool on Uniswap v4, as liquidity on the coin side only. The pool opens at the market cap you pick. From then on every buy brings USDC in and moves the price up,
            and every sell moves it down.
          </p>
          <table className="tbl docs-tbl">
            <thead>
              <tr>
                <th>Opening market cap</th>
                <th>Opening price</th>
                <th>$1,000 bought right after launch gets</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="num">$3,000</td>
                <td className="num">$0.000003</td>
                <td>about 24.4% of the supply</td>
              </tr>
              <tr>
                <td className="num">$5,000 (default)</td>
                <td className="num">$0.000005</td>
                <td>about 16.2% of the supply</td>
              </tr>
              <tr>
                <td className="num">$10,000</td>
                <td className="num">$0.00001</td>
                <td>about 8.8% of the supply</td>
              </tr>
            </tbody>
          </table>
          <p>
            A lower opening is cheaper and moves faster. A higher one is calmer and harder for snipers. The real opening price can sit up to about 2% from these numbers, because Uniswap prices move in fixed steps.
          </p>
          <p>Direct coins launched before 24 December 2026 opened at $10K, $15K or $25K. They trade, pay fees and stake exactly as before.</p>
          <ul>
            <li>The liquidity is locked for good. The launch contract has no way to remove it, and nobody else owns it.</li>
            <li>The pool charges no Uniswap LP fee. Our hook takes the 3% in USDC on every swap, split the same way as on the curve.</li>
            <li>Staking opens at launch: 0.5% of every swap goes to the coin&apos;s stakers from the first trade.</li>
            <li>There is no crown and no reserve, so a Direct coin earns no Tydro interest.</li>
            <li>The creator&apos;s first buy happens inside the launch transaction, before anyone else can trade, and is capped at 5% of the supply.</li>
            <li>A Direct coin&apos;s price can move fast in its first minutes.</li>
          </ul>
        </section>

        <section id="curve">
          <h2>The curve</h2>
          <p>This part is about Curve launches.</p>
          <p>
            Each coin is priced by one constant-product curve with virtual reserves of <CrownFact what="virtualQuote" /> USDC and 1,074,000,000 coins. Buying moves the price up, selling moves it down, and the same amount always costs the same at the same point. There
            is no order book and no one to trade against: the curve itself is the other side.
          </p>
          <p>
            The first coin costs about <CrownFact what="firstPrice" /> (market cap <CrownFact what="startMcap" />). The last coin on the curve costs about{' '}
            <CrownFact what="lastPrice" /> (market cap about <CrownFact what="endMcap" />). These figures follow the crown target for new launches; a coin
            already launched keeps the target it started with.
          </p>
        </section>

        <section id="fees">
          <h2>Fees</h2>
          <p>Every buy and every sell pays 3%, taken in USDC. The split is the same on the curve and on Uniswap, for Curve and Direct coins alike:</p>
          <table className="tbl docs-tbl">
            <tbody>
              <tr>
                <td>Creator</td>
                <td className="num">1.5%</td>
                <td>Waits in the contract until the creator claims it. Claim any time.</td>
              </tr>
              <tr>
                <td>INKING</td>
                <td className="num">1.0%</td>
                <td>Runs the protocol.</td>
              </tr>
              <tr>
                <td>Stakers</td>
                <td className="num">0.5%</td>
                <td>On a Curve coin before the crown, it is saved and added to the coin&apos;s Uniswap liquidity at the crown. After the crown, and on Direct coins from the first trade, it goes to the coin&apos;s stakers.</td>
              </tr>
            </tbody>
          </table>
          <p>
            The 3% is the only trading fee. One more fee applies to Curve coins, once: at the crown, 2% of the USDC raised on the curve goes to INKING. It is taken
            from the raised USDC, not from traders.
          </p>
          <p>The coin itself has no transfer tax, so it works with every wallet, exchange and app.</p>
        </section>

        <section id="crown">
          <h2>The crown</h2>
          <p>
            When <CrownFact what="target" /> of USDC has been raised on the curve, the coin is <b>crowned</b>. One transaction, which anyone can send, moves its liquidity to a Uniswap v4 pool. Until it lands the coin cannot be traded.
          </p>
          <ul>
            <li>2% of the USDC raised goes to INKING.</li>
            <li>The rest, plus the saved 0.5% fee share and the reserve&apos;s 70% interest share, becomes the coin&apos;s Uniswap liquidity together with the 200,000,000 coins kept for it.</li>
            <li>That liquidity is locked for good: no wallet can pull it.</li>
            <li>Trading carries on in the pool, with the same 3% fee taken by our Uniswap hook, and staking opens.</li>
          </ul>
          <p>Direct coins skip the crown: they start in their Uniswap pool.</p>
        </section>

        <section id="staking">
          <h2>Staking</h2>
          <p>
            Every coin with a Uniswap pool gets a staking pool: crowned Curve coins from the crown, Direct coins from launch. Stakers share 0.5% of every swap in that coin&apos;s pool, paid in USDC, in proportion to what they stake.
          </p>
          <ul>
            <li>No lock and no penalty: unstake any amount at any time.</li>
            <li>Claim rewards whenever you like.</li>
            <li>Rewards come only from real trading, so they rise and fall with volume.</li>
          </ul>
          <Link href="/stake" className="btn">
            Open staking
          </Link>
        </section>

        <section id="reserve">
          <h2>The reserve</h2>
          <p>
            The USDC behind each curve is its reserve. 90% of it is lent on Tydro, Ink&apos;s lending market, and earns interest. 10% stays ready, so sells are paid at once; a large sell pulls the rest from Tydro in the same transaction.
          </p>
          <p>
            Interest is shared: 70% goes to the coin&apos;s Uniswap liquidity at the crown, 20% to the creator, 10% to INKING. At the crown the reserve leaves Tydro; after
            INKING&apos;s 2%, it becomes the locked Uniswap liquidity.
          </p>
          <p>Only Curve coins have a reserve. Direct coins keep all their USDC in the Uniswap pool.</p>
        </section>

        <section id="gas">
          <h2>Paying with ETH, and gas</h2>
          <p>
            Every coin trades against USDC, but you can pay with ETH. Your ETH is first swapped to USDC on Uniswap v4 (the ETH/USDC pool on Ink), then the
            normal buy runs. Payouts always arrive in USDC.
          </p>
          <p>Network fees are paid in ETH for now. Paying them in USDC through Ink Paymaster is planned.</p>
        </section>

        <section id="risks">
          <h2>Risks</h2>
          <ul>
            <li>Coins launched here are made by anyone. Most will lose value. Only trade what you can lose.</li>
            <li>The contracts have been checked by the team (tests, fuzzing and code scanners), not by an outside audit firm.</li>
            <li>The reserve of Curve coins relies on Tydro. A problem at Tydro could delay or reduce the USDC lent there.</li>
            <li>Direct coins open at a low market cap, so their price can swing hard in the first minutes.</li>
            <li>Staking rates come from past trading and are not a promise.</li>
            <li>Nothing on INKING is investment advice.</li>
          </ul>
        </section>

        <section id="contracts">
          <h2>Contracts</h2>
          {OURS.length === 0 ? (
            <p>INKING&apos;s own contracts are not deployed yet. Their addresses will be listed here after deployment. These are the official Ink contracts INKING uses:</p>
          ) : (
            <>
              <p>
                {IS_FORK
                  ? "INKING's own contracts. These are local test addresses on a fork of Ink: they do not exist on Ink mainnet."
                  : "INKING's own contracts on Ink:"}
              </p>
              <table className="tbl docs-tbl">
                <tbody>
                  {OURS.map(([name, a]) => (
                    <tr key={name}>
                      <td>
                        <BrandLogo name="ink" size={16} decorative /> {name}
                      </td>
                      <td className="num">
                        {IS_FORK ? (
                          a
                        ) : (
                          <a href={`${EXPLORER}${a}`} target="_blank" rel="noopener noreferrer">
                            {a}
                            <Icon name="external" size={13} />
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>These are the official Ink contracts INKING uses:</p>
            </>
          )}

          <table className="tbl docs-tbl">
            <tbody>
              {EXTERNAL.map(([name, a, logo]) => (
                <tr key={name}>
                  <td>
                    <BrandLogo name={logo} size={16} decorative /> {name}
                  </td>
                  <td className="num">
                    <a href={`${EXPLORER}${a}`} target="_blank" rel="noopener noreferrer">
                      {a}
                      <Icon name="external" size={13} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Paying with ETH uses Uniswap v4&apos;s native ETH / USDC pool on Ink with a 0.30% fee, the deepest one (pool id{' '}
            <span className="num">0x45a5aed4…faecfb2583</span>).
          </p>
        </section>
      </article>
    </div>
  );
}
