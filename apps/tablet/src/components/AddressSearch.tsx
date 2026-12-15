/** Recherche d'adresse avec propositions (géocodage IGN, France uniquement). */
import { useEffect, useState } from "react";
import { parseSuggestions, type AddressSuggestion } from "../domain/site";
import { searchAddress } from "../services/geo";
import { useOnline } from "./hooks";

export function AddressSearch({ onPick }: { onPick: (address: AddressSuggestion) => void }) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [status, setStatus] = useState("");
  const online = useOnline();

  useEffect(() => {
    setSuggestions([]);
    setStatus("");
    // Le service refuse les requêtes très courtes, et les frappes sont regroupées.
    if (query.trim().length < 4 || !online) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      setStatus("Recherche…");
      searchAddress(query.trim(), abort.signal)
        .then((json) => {
          const found = parseSuggestions(json);
          setSuggestions(found);
          setStatus(found.length ? "" : "Aucune adresse trouvée.");
        })
        .catch((e) => {
          if (!abort.signal.aborted) setStatus(`Recherche impossible : ${(e as Error).message}`);
        });
    }, 500);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, online]);

  return (
    <div className="address-search">
      <label htmlFor="address">Adresse de l'intervention</label>
      <input
        id="address"
        type="search"
        autoFocus
        autoComplete="off"
        placeholder="Numéro, rue, commune"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        disabled={!online}
      />
      {!online && <p className="muted">La recherche d'adresse demande une connexion internet.</p>}
      {status && (
        <p className="muted" role="status">
          {status}
        </p>
      )}
      {suggestions.map((s) => (
        <button key={s.banId || s.label} className="btn answer" onClick={() => onPick(s)}>
          {s.label}
        </button>
      ))}
    </div>
  );
}
