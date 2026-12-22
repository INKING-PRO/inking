import { notFound } from 'next/navigation';
import { DeployTool } from './DeployTool';

export const metadata = { title: 'Deploy' };

/** The owner's deploy page: only on the local dev server, never in a production build. */
export default function DeployPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <DeployTool />;
}
