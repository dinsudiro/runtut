export default function LoadingRows({ label = 'Memuat…' }: { label?: string }) {
  return <div className="space-y-3" role="status">
    <span className="sr-only">{label}</span>
    {Array.from({ length: 5 }, (_, index) => <div key={index} className="rt-skeleton" aria-hidden="true" />)}
  </div>;
}
