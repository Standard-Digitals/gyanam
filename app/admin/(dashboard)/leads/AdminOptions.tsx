interface Option {
  value: string;
  label: string;
  role: string;
}

/** The staff to pick from in a dropdown: counsellors first, in their own group, then everyone else. Flat until someone is a counsellor. */
export function AdminOptions({ admins }: { admins: Option[] }) {
  const counsellors = admins.filter((a) => a.role === 'counsellor');
  const others = admins.filter((a) => a.role !== 'counsellor');
  const render = (list: Option[]) =>
    list.map((a) => (
      <option key={a.value} value={a.value}>
        {a.label}
      </option>
    ));
  if (counsellors.length === 0) return <>{render(others)}</>;
  return (
    <>
      <optgroup label="Counsellors">{render(counsellors)}</optgroup>
      {others.length > 0 && <optgroup label="Other staff">{render(others)}</optgroup>}
    </>
  );
}
