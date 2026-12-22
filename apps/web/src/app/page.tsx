import { Banner } from '@/components/Banner';
import { KingRow, StatStrip } from '@/components/ExploreTop';
import { InkMarket } from '@/components/InkMarket';
import { LiveRail } from '@/components/LiveRail';
import { TokenFeed } from '@/components/TokenFeed';

export default function Explore() {
  return (
    <div className="explore wrap">
      <Banner />
      <StatStrip />
      <KingRow />
      <div className="explore-main">
        <TokenFeed />
        <LiveRail />
      </div>
      <InkMarket />
    </div>
  );
}
