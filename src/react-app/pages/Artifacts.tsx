import { useEffect, useState } from "react";
import TopBar from "../components/TopBar";
import ArsenalIcon from "../components/arsenal/ArsenalIcon";
import "./Vault.css";
import "./VaultCollections.css";
import "./Artifacts.css";

export default function Artifacts() {
  const [artifacts, setArtifacts] = useState<Record<string, number>>({});
  const [status, setStatus] = useState("Loading artifacts…");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/game/artifacts", { credentials: "include", signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (response.status === 401) throw new Error("Sign in to view your artifacts.");
        if (!response.ok) throw new Error("Unable to load artifacts.");
        return response.json() as Promise<{ authenticated: boolean; artifacts: Record<string, number> }>;
      })
      .then(data => {
        if (controller.signal.aborted) return;
        if (!data.authenticated) throw new Error("Sign in to view your artifacts.");
        setArtifacts(data.artifacts ?? {});
        setStatus("");
      })
      .catch(error => { if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : "Unable to load artifacts."); });
    return () => controller.abort();
  }, []);
  return <div className="vault-screen">
    <TopBar/>
    <main className="vault-page">
      <section className="collections-page artifacts-page" aria-labelledby="artifacts-heading">
        <header className="collections-topline"><ArsenalIcon kind="artifact" className="collections-emblem"/><div><span className="vault-eyebrow">ARSENAL / ARTIFACTS</span><h1 id="artifacts-heading">ARTIFACT COLLECTIONS</h1></div></header>
        {status ? <p className="artifact-status" role="status">{status}</p> : Object.keys(artifacts).length ? <div className="artifact-list">{Object.entries(artifacts).map(([name,level])=><article className="artifact-entry" key={name}><ArsenalIcon kind="artifact" size="subpage"/><strong>{name}</strong><span>LEVEL {level}</span></article>)}</div> : <p className="artifact-status">No artifacts collected yet.</p>}
        <p className="artifact-status">Artifact upgrades are not available here yet.</p>
      </section>
    </main>
  </div>;
}
