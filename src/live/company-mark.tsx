import './experience/company-logo.css';

export function CompanyMark({ logoId, name }: { logoId?: string | null; name: string }) {
  return (
    <>
      {logoId && <img key={logoId} className="company-logo" src={`/api/logos/${logoId}`} alt="" />}
      <span className="desktop-wordmark-copy">{name}</span>
    </>
  );
}
