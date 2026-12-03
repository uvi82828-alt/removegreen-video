import ClientApp from '../../../ClientApp';

export const metadata = {
  title: 'Payment Cancelled | RemoveGreen',
  description: 'Your RemoveGreen subscription payment was cancelled.',
  robots: { index: false, follow: false },
  alternates: { canonical: '/payment/cancel' },
};

export default function Page() {
  return <ClientApp initialPath="/payment/cancel" />;
}
