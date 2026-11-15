import { useOutletContext, useSearchParams } from 'react-router-dom';

import WebStatus from '../web/WebStatus';
import type { LayoutContext } from '../ProtectedLayout';

export default function StatusPage() {
  const { darkMode } = useOutletContext<LayoutContext>();
  const [params] = useSearchParams();
  // The Board's View all arrives as /status?view=skills.
  return <WebStatus darkMode={darkMode} initialTab={params.get('view') === 'skills' ? 'skills' : undefined} />;
}
