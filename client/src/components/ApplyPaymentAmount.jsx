import React, { useState } from "react";
import { centsToText } from "../format.js";
import { familyLanguage } from "./FamilyArrival.jsx";

export default function ApplyPaymentAmount({ cents, amount, action, submitLabel, busy, onApply, children }) {
  const en = familyLanguage() === "en";
  const suggested = centsToText(cents);
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState("");
  const apply = async (value) => {
    if (await onApply(value)) setCustom(false);
  };
  return (
    <li className="py-2 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-y-1 gap-x-3">
        {children}
        <div className="flex flex-wrap gap-2">
          {!custom && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => apply(suggested)}>
            {action} {amount}
          </button>}
          <button type="button" className="btn btn-sm" aria-expanded={custom} disabled={busy}
            onClick={() => { setCustom(!custom); setValue(suggested); }}>
            {custom ? (en ? "Cancel" : "Cancelar") : (en ? "Change amount" : "Cambiar importe")}
          </button>
        </div>
      </div>
      {custom && <form className="mt-2 flex flex-wrap items-end gap-2"
        onSubmit={(event) => { event.preventDefault(); apply(value.trim() || suggested); }}>
        <label className="block">
          <span className="label">{en ? "Amount to apply" : "Importe a aplicar"}</span>
          <input type="text" inputMode="decimal" className="field field-sm w-32" value={value}
            placeholder={suggested} onChange={(e) => setValue(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-sm" disabled={busy}>{submitLabel}</button>
      </form>}
    </li>
  );
}
