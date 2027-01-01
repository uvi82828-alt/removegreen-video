import ClientApp from '../../ClientApp';

export const metadata = {
  title: 'Remove Green Screen Online — Video Tool | RemoveGreen',
  description: 'Remove green backgrounds from MP4, MOV, or WebM video online. Adjust the key, refine edges, preview the result, and export transparent video or a background replacement.',
  alternates: { canonical: '/remove-green-screen' },
};

export default function Page() {
  return <ClientApp initialPath="/remove-green-screen" />;
}
