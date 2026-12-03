import ClientApp from '../../../ClientApp';

export const metadata = {
  title: 'Feedback Admin | RemoveGreen',
  description: 'Private RemoveGreen feedback administration.',
  robots: { index: false, follow: false },
  alternates: { canonical: '/admin/feedback' },
};

export default function Page() {
  return <ClientApp initialPath="/admin/feedback" />;
}
