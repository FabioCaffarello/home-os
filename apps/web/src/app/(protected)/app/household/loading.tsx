export default function HouseholdLoading() {
  return (
    <div aria-busy="true" aria-live="polite" role="status">
      <span className="text-muted-foreground">Carregando sua casa…</span>
      <div aria-hidden="true" className="mt-7 max-w-xl space-y-4">
        <div className="h-24 rounded-xl bg-muted motion-reduce:animate-none animate-pulse" />
        <div className="h-32 rounded-xl bg-muted motion-reduce:animate-none animate-pulse" />
      </div>
    </div>
  );
}
