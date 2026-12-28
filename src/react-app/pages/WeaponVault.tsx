import {WEAPON_TOKEN,WEAPON_TOKEN_TOOLTIP,type TokenStoreReceipt} from "../../shared/weapon-tokens";
import {showActivityLoot} from "../components/ActivityLootOverlay";
import VaultProjection from "../components/VaultProjection";
import type {VaultSimulatorSnapshot} from "../../shared/vault-simulator";
import ArsenalIcon from "../components/arsenal/ArsenalIcon";
import { getUiIcon } from "../lib/uiIcons";
import { findWeaponIcon, fallbackWeaponIconOnError } from "../lib/weaponIcons";
import { getEndgameBanner } from "../lib/endgameBanners";
import { getCrawlBanner } from "../lib/crawlBanners";
import { getPinnacleBanner } from "../lib/pinnacleBanners";
import { createPortal } from "react-dom";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import TopBar from "../components/TopBar";
import { fetchProfileSnapshot, invalidateProfileSnapshot } from "../lib/profileRequest";
import ArsenalLayout from "../components/arsenal/ArsenalLayout";
import VaultMaterials from "../components/arsenal/VaultMaterials";
import VaultTransition from "../components/arsenal/VaultTransition";

import {
  getVaultActivity,
  getVaultCategory,
  VAULT_CATEGORIES,
} from "../data/vaultCategories";


import "./WeaponVault.css";

const glimmerIcon = getUiIcon("currencies/glimmer.png");
const lumiaLeavesIcon = getUiIcon("currencies/lumia-leaves.png");
const enhancementCoreIcon = getUiIcon("upgrade-materials/enhancement-core.png");
const enhancementPrismIcon = getUiIcon("upgrade-materials/enhancement-prism.png");
const ascendantShardIcon = getUiIcon("upgrade-materials/ascendant-shard.png");
const ascendantAlloyIcon = getUiIcon("upgrade-materials/ascendant-alloy.png");

export type WeaponTier =
  | "normal"
  | "adept";

type WeaponVaultProps = {
  simulator?: VaultSimulatorSnapshot;
  categorySlug: string;
  activitySlug?: string;
  embedded?: boolean;
  focusWeapon?: string;
  favorites?: string[];
  onToggleFavorite?: (name: string) => Promise<void>;
  tokenBalance?: number;
  onTokenPurchase?: (balance:number)=>void;
  selectedTier?: WeaponTier;
  onTierChange?: (tier: WeaponTier) => void;
};

type WeaponOwnership = {
  tokenCost?: number;
  owned: boolean;
  masterwork: number;
};

type WeaponData = {
  name: string;
  rarity: string | null;
  source: string | null;
  activityType: string | null;
  variantSuffix?: "Adept" | "Timelost" | "Harrowed";
  normal: WeaponOwnership;
  adept: WeaponOwnership;
};

type WeaponResponse = {
  weaponTokens?: number;
  authenticated: boolean;
  canManageVault?: boolean;
  source?: string;
  weapons: WeaponData[];
};

type ProfileResponse = {
  authenticated: boolean;
  currencies: Record<string, number>;
  upgradeMaterials: Record<string, number>;
};

type VisibleWeapon = {
  tokenCost?: number;
  name: string;
  catalogName: string;
  rarity: string | null;
  source: string | null;
  activityType: string | null;
  owned: boolean;
  masterwork: number;
  image: string | null;
};

type MasterworkResponse = {
  success?: boolean;
  error?: string;
  weaponName?: string;
  previousMasterwork?: number;
  masterwork?: number;
  ranksGained?: number;
  maxMasterwork?: number;
  cost?: Record<string, number>;
};

const masterworkMaterialIcons: Record<string, string> = {
  glimmer: glimmerIcon,
  "lumia leaves": lumiaLeavesIcon,
  "enhancement core": enhancementCoreIcon,
  "enhancement prism": enhancementPrismIcon,
  "ascendant shard": ascendantShardIcon,
  "ascendant alloy": ascendantAlloyIcon,
};

function getMasterworkMaterialIcon(material: string): string | undefined {
  return masterworkMaterialIcons[material.trim().toLowerCase()];
}

const MAX_MASTERWORK = 77;
function showSimulatorPurchaseLoot(weapon:VisibleWeapon){
  showActivityLoot({weapons:[{dropped:true,name:weapon.name,adept:weapon.name!==weapon.catalogName,rarity:weapon.rarity}],materials:{},xp:0,source:"Vault Simulator · Preview",origin:"discordiny"},()=>{});
}

type MasterworkCostPreview = { cost: Record<string, number>; ranks: number; affordable: boolean };

// Mirrors getVaultMasterworkCost in the Worker. Keep both formulas in sync.
function costForMasterworkRank(weapon: VisibleWeapon, level: number): Record<string, number> {
  const special = /\s*\((Adept|Timelost|Harrowed)\)\s*$/i.test(weapon.name);
  const exotic = special || (weapon.rarity ?? "Legendary").trim().toLowerCase() === "exotic";
  const cost: Record<string, number> = { Glimmer: 2500 * (level + 1) };
  if (exotic) {
    cost["Enhancement Core"] = (level * 2 + 4) * 2;
    cost["Enhancement Prism"] = (level * 2 + 3) * 2;
  } else {
    cost["Enhancement Core"] = (level * 2 + 3) * 3;
    cost["Enhancement Prism"] = (level + 1) * 3;
  }
  cost["Ascendant Shard"] = (level + 1) * 2;
  if (level >= 3) cost["Ascendant Alloy"] = level - 2;
  return cost;
}

function getMasterworkPreview(
  weapon: VisibleWeapon,
  amount: number | "max",
  currencies: Record<string, number>,
  upgradeMaterials: Record<string, number>,
): MasterworkCostPreview {
  const available = { ...currencies, ...upgradeMaterials };
  const cost: Record<string, number> = {};
  const current = Math.min(MAX_MASTERWORK, Math.max(0, weapon.masterwork));
  const target = amount === "max" ? MAX_MASTERWORK : Math.min(MAX_MASTERWORK, current + amount);
  let ranks = 0;
  for (let level = current; level < target; level++) {
    const next = { ...cost };
    for (const [material, count] of Object.entries(costForMasterworkRank(weapon, level))) {
      next[material] = (next[material] ?? 0) + count;
    }
    const canAfford = Object.entries(next).every(([material, count]) =>
      (available[material] ?? 0) >= count,
    );
    if (amount === "max" && !canAfford) break;
    Object.assign(cost, next);
    ranks++;
  }
  const affordable = ranks > 0 && Object.entries(cost).every(([material, count]) =>
    (available[material] ?? 0) >= count,
  );
  return { cost, ranks, affordable };
}


export function WeaponTierControl({ tier, onChange }: { tier: WeaponTier; onChange: (tier: WeaponTier) => void }) {
  return (
    <div className={tier === "adept" ? "weapon-tier-switch weapon-tier-switch-adept" : "weapon-tier-switch"} role="group" aria-label="Weapon tier">
      <div className="weapon-tier-slider" aria-hidden="true" />
      <button type="button" className={tier === "normal" ? "weapon-tier-option active" : "weapon-tier-option"} aria-pressed={tier === "normal"} onClick={() => onChange("normal")}>NORMAL</button>
      <button type="button" className={tier === "adept" ? "weapon-tier-option active" : "weapon-tier-option"} aria-pressed={tier === "adept"} onClick={() => onChange("adept")}>ADEPT</button>
    </div>
  );
}

function WeaponVault({
  simulator,
  categorySlug,
  activitySlug,
  embedded = false,
  focusWeapon,
  favorites = [],
  onToggleFavorite,
  tokenBalance,onTokenPurchase,
}: WeaponVaultProps) {
  const activity =
    activitySlug
      ? getVaultActivity(
          categorySlug,
          activitySlug,
        )
      : undefined;

  // Legacy /vault/daily/<activity> bookmarks now point back to the
  // activity's current parent category rather than the retired Daily tab.
  const category = getVaultCategory(categorySlug) ??
    VAULT_CATEGORIES.find(item => activity && item.activities?.includes(activity));

  const weaponSource =
    activity?.weaponSource ??
    category?.directSource ??
    null;

  const collectionName =
    activity?.name ??
    category?.name ??
    "Weapon Vault";

  const activityBanner = getEndgameBanner(weaponSource) ?? getCrawlBanner(weaponSource) ?? getPinnacleBanner(weaponSource);

  const [weapons, setWeapons] =
    useState<WeaponData[]>(
      simulator?.weapons??[],
    );

  const [profile, setProfile] =
    useState<ProfileResponse | null>(
      simulator?.profile??null,
    );

  const [loading, setLoading] =
    useState(!simulator);

  const [error, setError] =
    useState("");


  const materialExchangeRevision=useRef(0);
  const latestMaterialExchanges=useRef(new Map<string,{revision:number;receipt:TokenStoreReceipt}>());
  const [localTokenBalance,setLocalTokenBalance]=useState<number|undefined>(simulator?.weaponTokens);
  const [purchasing,setPurchasing]=useState(false);
  const [purchaseError,setPurchaseError]=useState("");
  const tokens=tokenBalance??localTokenBalance??profile?.currencies?.[WEAPON_TOKEN]??0;
  const [canManageVault, setCanManageVault] = useState(false);
  const [adminRank, setAdminRank] = useState(0);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [selectedWeapon, setSelectedWeapon] =
    useState<VisibleWeapon | null>(null);

  const [masterworking, setMasterworking] =
    useState(false);

  const [masterworkError, setMasterworkError] =
    useState("");


  const [requestedRanks, setRequestedRanks] = useState(1);
  const remainingRanks = selectedWeapon ? MAX_MASTERWORK - selectedWeapon.masterwork : 0;
  const safeRanks = Math.min(Math.max(1, requestedRanks), Math.max(1, remainingRanks));
  const selectedPreview = useMemo(() => selectedWeapon && profile
    ? getMasterworkPreview(selectedWeapon, safeRanks, profile.currencies ?? {}, profile.upgradeMaterials ?? {})
    : null, [selectedWeapon, profile, safeRanks]);
  const affordablePreview = useMemo(() => selectedWeapon && profile
    ? getMasterworkPreview(selectedWeapon, "max", profile.currencies ?? {}, profile.upgradeMaterials ?? {})
    : null, [selectedWeapon, profile]);
  const maxAffordableRanks = affordablePreview?.ranks ?? 0;

  useEffect(()=>{
    if(simulator)return;
    function onExchange(event:Event){
      const receipt=(event as CustomEvent<TokenStoreReceipt>).detail;
      if(!receipt?.success)return;
      const revision=++materialExchangeRevision.current;
      latestMaterialExchanges.current.set(receipt.material,{revision,receipt});
      setLocalTokenBalance(receipt.balance);
      setProfile(old=>old?{...old,currencies:{...old.currencies,[WEAPON_TOKEN]:receipt.balance},
        upgradeMaterials:{...old.upgradeMaterials,[receipt.material]:receipt.materialBalance}}:old);
    }
    window.addEventListener("discordiny:token-material-exchanged",onExchange);
    return()=>window.removeEventListener("discordiny:token-material-exchanged",onExchange);
  },[simulator]);

  useEffect(() => {
    if(simulator)return;
    if (!weaponSource) {
      setLoading(false);
      return;
    }

    async function loadWeaponVault() {
      try {
        const materialRevision=materialExchangeRevision.current;
        setLoading(true);
        setError("");

        const weaponUrl =
          `/api/game/weapons?source=${encodeURIComponent(
            weaponSource as string,
          )}`;

        const [weaponResponse, profileResult] = await Promise.all([
          fetch(weaponUrl, { credentials: "include" }),
          fetchProfileSnapshot<ProfileResponse>(8000, "materials"),
        ]);

        const weaponResult =
          (await weaponResponse.json()) as WeaponResponse;

        if (
          !weaponResponse.ok ||
          !weaponResult.authenticated
        ) {
          throw new Error(
            "Failed to load weapon collection.",
          );
        }

        if (
          !profileResult.authenticated
        ) {
          throw new Error(
            "Failed to load Vault materials.",
          );
        }

        setCanManageVault(weaponResult.canManageVault === true);
        setLocalTokenBalance(weaponResult.weaponTokens);
        if (
          Array.isArray(
            weaponResult.weapons,
          )
        ) {
          setWeapons(
            weaponResult.weapons,
          );
        } else {
          setWeapons([]);
        }

        // An exchange can complete while the initial collection fetch is
        // pending. Keep the newly acknowledged material/token totals.
        const overlapping=[...latestMaterialExchanges.current.values()]
          .filter(entry=>entry.revision>materialRevision).sort((a,b)=>a.revision-b.revision);
        let nextProfile=profileResult;
        for(const {receipt} of overlapping){
          nextProfile={...nextProfile,currencies:{...nextProfile.currencies,[WEAPON_TOKEN]:receipt.balance},
            upgradeMaterials:{...nextProfile.upgradeMaterials,[receipt.material]:receipt.materialBalance}};
          setLocalTokenBalance(receipt.balance);
        }
        setProfile(nextProfile);
      } catch (err) {
        if (
          err instanceof Error
        ) {
          setError(
            err.message,
          );
        } else {
          setError(
            "Failed to load weapon vault.",
          );
        }
      } finally {
        setLoading(false);
      }
    }

    void loadWeaponVault();
  }, [weaponSource,simulator]);

  useEffect(() => { setSelectedWeapon(null); }, [weaponSource]);

  const visibleWeapons =
    useMemo<VisibleWeapon[]>(
      () => {
        if (!weaponSource) {
          return [];
        }

        return weapons.flatMap((weapon) => {
          const baseName = weapon.name.replace(/\s*\((Adept|Timelost|Harrowed)\)\s*$/i, "").trim();
          const suffix = weapon.variantSuffix ?? "Adept";
          const toVisible = (variant: "normal" | "adept"): VisibleWeapon => {
            const displayName = variant === "adept" ? `${baseName} (${suffix})` : baseName;
            const ownership = weapon[variant];
            return {
              name: displayName, catalogName: baseName, rarity: weapon.rarity,
              source: weapon.source, activityType: weapon.activityType,
              owned: ownership.owned, masterwork: ownership.masterwork, tokenCost:ownership.tokenCost,
              image: findWeaponIcon(weaponSource, displayName) ?? findWeaponIcon(weaponSource, weapon.name) ?? null,
            };
          };
          // Show the Adept slot alongside its Normal counterpart only when the catalog supports it.
          // The API's adept ownership entry is the source of truth for the variant.
          return [toVisible("normal"), toVisible("adept")];
        });
      },
      [weapons, weaponSource],
    );

  useEffect(() => {
    if (!focusWeapon || loading || !visibleWeapons.length) return;
    const id = window.requestAnimationFrame(() => {
      const target = Array.from(document.querySelectorAll<HTMLElement>('.weapon-vault-item[data-weapon-name]'))
        .find(element => element.dataset.weaponName?.toLowerCase() === focusWeapon.toLowerCase());
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.classList.add('weapon-vault-focused');
    });
    return () => window.cancelAnimationFrame(id);
  }, [focusWeapon, loading, visibleWeapons]);

  const collectionOwned =
    visibleWeapons.filter(
      (weapon) => weapon.owned,
    ).length;

  const collectionTotal =
    visibleWeapons.length;
  const collectionMaxed = visibleWeapons.filter(weapon => weapon.owned && weapon.masterwork >= MAX_MASTERWORK).length;

  async function readMasterworkResponse(response: Response): Promise<MasterworkResponse> {
    const body = await response.text();
    let parsed: MasterworkResponse | null = null;
    try {
      parsed = JSON.parse(body) as MasterworkResponse;
    } catch {
      // Cloudflare or the Worker may return plain text/HTML on a server error.
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error(
        response.ok
          ? "Masterwork API returned an invalid response."
          : `Masterwork API error (${response.status}). Check the Cloudflare Worker logs.`,
      );
    }
    if (!response.ok) {
      throw new Error(parsed.error ?? `Masterwork API error (${response.status}).`);
    }
    return parsed;
  }

  async function masterworkWeapon(amount: number) {
    if (
      !selectedWeapon ||
      !selectedWeapon.owned ||
      selectedWeapon.masterwork >= MAX_MASTERWORK
    ) {
      return;
    }

    if(simulator){
      if(!profile)return;
      const preview=getMasterworkPreview(selectedWeapon,amount,profile.currencies,profile.upgradeMaterials);
      if(!preview.affordable)return;
      const rank=selectedWeapon.masterwork+preview.ranks;
      const variant=selectedWeapon.name===selectedWeapon.catalogName?"normal":"adept";
      setWeapons(old=>old.map(w=>w.name===selectedWeapon.catalogName?{...w,[variant]:{...w[variant],masterwork:rank}}:w));
      setSelectedWeapon(old=>old?{...old,masterwork:rank}:old);
      setProfile(old=>{
        if(!old)return old;
        const currencies={...old.currencies},upgradeMaterials={...old.upgradeMaterials};
        for(const [name,cost] of Object.entries(preview.cost)){
          const balances=name in upgradeMaterials?upgradeMaterials:currencies;
          balances[name]=Math.max(0,(balances[name]??0)-cost);
        }
        return {...old,currencies,upgradeMaterials};
      });
      setRequestedRanks(1);
      return;
    }
    try {
      setMasterworking(true);
      setMasterworkError("");

      const response = await fetch(
        "/api/game/weapons/masterwork",
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            weaponName: selectedWeapon.name,
            amount,
          }),
        },
      );

      const result =
        (await readMasterworkResponse(response)) as MasterworkResponse;

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ?? "Masterwork failed.",
        );
      }

      // Masterworking changes power and currencies: refresh the profile.
      invalidateProfileSnapshot();
      const [weaponResponse, profileResult] = await Promise.all([
        fetch(
          `/api/game/weapons?source=${encodeURIComponent(weaponSource as string)}`,
          { credentials: "include" },
        ),
        fetchProfileSnapshot<ProfileResponse>(0, "materials"),
      ]);

      const weaponResult =
        (await weaponResponse.json()) as WeaponResponse;

      setWeapons(weaponResult.weapons ?? []);
      setProfile(profileResult);

      setSelectedWeapon((current) =>
        current
          ? {
              ...current,
              masterwork: result.masterwork ?? current.masterwork,
            }
          : current,
      );

      setRequestedRanks(1);
      window.dispatchEvent(new Event('discordiny:weapon-masterworked'));
    } catch (err) {
      setMasterworkError(
        err instanceof Error
          ? err.message
          : "Masterwork failed.",
      );
    } finally {
      setMasterworking(false);
    }
  }

  async function selectWeaponForMasterwork(weapon: VisibleWeapon) {
    if (!simulator && !weapon.owned && !canManageVault && !weapon.tokenCost) return;
    setPurchaseError("");

    setAdminRank(weapon.masterwork);
    setAdminError('');
    setSelectedWeapon(weapon);
    setRequestedRanks(1);
    setMasterworkError("");

    // Cost preview uses the already-loaded profile snapshot; no extra GET request.

  }

  async function buyWeapon(weapon:VisibleWeapon) {
    if(purchasing||weapon.owned||!weapon.tokenCost||!weapon.source)return;
    if(simulator){
      if(tokens<weapon.tokenCost)return;
      const balance=tokens-weapon.tokenCost,variant=weapon.name===weapon.catalogName?"normal":"adept";
      setLocalTokenBalance(balance);
      setProfile(old=>old?{...old,currencies:{...old.currencies,[WEAPON_TOKEN]:balance}}:old);
      setWeapons(old=>old.map(w=>w.name===weapon.catalogName?{...w,[variant]:{...w[variant],owned:true,masterwork:0}}:w));
      setSelectedWeapon(old=>old?.name===weapon.name?{...old,owned:true,masterwork:0}:old);
      showSimulatorPurchaseLoot(weapon);
      return;
    }
    setPurchasing(true);setPurchaseError("");
    try{
      const response=await fetch("/api/game/vault/weapon-tokens",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({source:weapon.source,weaponName:weapon.name})});
      const result=await response.json() as {success?:boolean;error?:string;balance?:number;weapon?:string};
      if(typeof result.balance==="number"){
        setLocalTokenBalance(result.balance);onTokenPurchase?.(result.balance);
        setProfile(old=>old?{...old,currencies:{...old.currencies,[WEAPON_TOKEN]:result.balance!}}:old);
      }
      if(!response.ok||!result.success)throw Error(result.error??"Purchase failed.");
      const variant=/\((Adept|Timelost|Harrowed)\)$/i.test(weapon.name)?"adept":"normal";
      setWeapons(old=>old.map(w=>w.name===weapon.catalogName?{...w,[variant]:{...w[variant],owned:true,masterwork:0}}:w));
      setSelectedWeapon(old=>old?.name===weapon.name?{...old,owned:true,masterwork:0}:old);
      showActivityLoot({weapons:[{dropped:true,name:result.weapon??weapon.name,adept:variant==="adept",rarity:weapon.rarity}],materials:{},xp:0,source:"Vault · Weapon Tokens",origin:"discordiny"},()=>{});
      invalidateProfileSnapshot();
      window.dispatchEvent(new Event("discordiny:weapon-masterworked"));
    }catch(error){setPurchaseError(error instanceof Error?error.message:"Purchase failed.");}
    finally{setPurchasing(false);}
  }

  async function adminSetWeapon(weapon: VisibleWeapon, rank: number) {
    if (simulator || !canManageVault || adminBusy) return;
    setAdminBusy(true); setAdminError("");
    try {
      const response = await fetch("/api/game/vault/admin-weapon", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weaponName: weapon.name, masterwork: rank }),
      });
      const result = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !result.success) throw new Error(result.error || "Vault edit failed.");
      setWeapons(previous => previous.map(entry => {
        if (entry.name.toLowerCase() !== weapon.catalogName.toLowerCase()) return entry;
        const special = weapon.name !== weapon.catalogName;
        return { ...entry, [special ? "adept" : "normal"]: { owned: true, masterwork: rank } };
      }));
      setSelectedWeapon(previous => previous ? { ...previous, owned: true, masterwork: rank } : previous);
      setAdminRank(rank);
      invalidateProfileSnapshot();
      window.dispatchEvent(new Event("discordiny:weapon-masterworked"));
    } catch (error) { setAdminError(error instanceof Error ? error.message : "Vault edit failed."); }
    finally { setAdminBusy(false); }
  }
  function navigate(
    path: string,
  ) {
    window.location.href =
      path;
  }


  if (
    !category ||
    !weaponSource
  ) {
    if (embedded) return <div className="weapon-vault-status">Weapon collection not found.</div>;
    return (
      <div className="weapon-vault-screen">
        <TopBar />

        <div className="weapon-vault-page">
          <div className="weapon-vault-status weapon-vault-status-error">
            Weapon collection not
            found.
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    if (embedded) return <div className="weapon-vault-status">Loading weapon collection...</div>;
    return (
      <div className="weapon-vault-screen">
        <TopBar />

        <div className="weapon-vault-page">
          <div className="weapon-vault-status">
            Loading weapon
            collection...
          </div>
        </div>
      </div>
    );
  }

  if (
    error ||
    !profile
  ) {
    if (embedded) return <div className="weapon-vault-status weapon-vault-status-error">{error || "Failed to load weapon vault."}</div>;
    return (
      <div className="weapon-vault-screen">
        <TopBar />

        <div className="weapon-vault-page">
          <div className="weapon-vault-status weapon-vault-status-error">
            {error ||
              "Failed to load weapon vault."}
          </div>
        </div>
      </div>
    );
  }

  const masterworkModal = selectedWeapon && createPortal(
                <div
                  className="weapon-masterwork-backdrop"
                  onMouseDown={(event) => {
                    if (event.target === event.currentTarget) {
                      setSelectedWeapon(null);
                    }
                  }}
                >
                  <section
                    className={
                      selectedWeapon.masterwork >= MAX_MASTERWORK
                        ? "weapon-masterwork-modal weapon-masterwork-modal-maxed"
                        : "weapon-masterwork-modal"
                    }
                    role="dialog"
                    aria-modal="true"
                    aria-label={`${selectedWeapon.name} masterwork`}
                  >
                    <button
                      type="button"
                      className="weapon-masterwork-close"
                      onClick={() => setSelectedWeapon(null)}
                    >
                      ×
                    </button>

                    {selectedWeapon.image && (
                      <img
                        src={selectedWeapon.image}
                        alt=""
                        className="weapon-masterwork-image"
                        onError={fallbackWeaponIconOnError}
                      />
                    )}

                    <span className="weapon-masterwork-eyebrow">
                      {selectedWeapon.owned?"WEAPON MASTERWORK":"WEAPON UNLOCK"}
                    </span>
                    <h2>{selectedWeapon.name}</h2>
                    {simulator&&<p className="vault-simulator-modal-note">SIMULATION · No real materials or tokens will be spent.</p>}
                    {selectedWeapon.owned&&<><strong className="weapon-masterwork-rank">
                      {selectedWeapon.masterwork} / {MAX_MASTERWORK}
                    </strong>

                    <div className="weapon-masterwork-track">
                      <i
                        style={{
                          width: `${Math.min(100, selectedWeapon.masterwork / MAX_MASTERWORK * 100)}%`,
                        }}
                      />
                    </div>

                    </>}
                    {!selectedWeapon.owned&&!!selectedWeapon.tokenCost&&<div className="vault-token-purchase"><div title={WEAPON_TOKEN_TOOLTIP}><img src={getUiIcon("currencies/weapon-token.png")} alt="Weapon Tokens"/><strong>{tokens.toLocaleString()} / {selectedWeapon.tokenCost}</strong></div><button type="button" className="weapon-masterwork-upgrade" disabled={purchasing||tokens<selectedWeapon.tokenCost} onClick={()=>void buyWeapon(selectedWeapon)}>{purchasing?"PURCHASING…":tokens<selectedWeapon.tokenCost?"NOT ENOUGH WEAPON TOKENS":`UNLOCK FOR ${selectedWeapon.tokenCost} WEAPON TOKENS`}</button>{purchaseError&&<p role="alert" className="weapon-masterwork-error">{purchaseError}</p>}</div>}
                    {canManageVault && (
                      <div className="weapon-masterwork-admin">
                        <strong>ACCOUNT 1 · VAULT CONTROLS</strong>
                        {!selectedWeapon.owned && <button type="button" disabled={adminBusy}
                          onClick={() => void adminSetWeapon(selectedWeapon, 0)}>GIVE MYSELF WEAPON</button>}
                        <label htmlFor="vault-admin-rank">Set masterwork rank (0–77)</label>
                        <div className="weapon-masterwork-admin-row">
                          <input id="vault-admin-rank" type="number" min={0} max={77} value={adminRank}
                            onChange={event => setAdminRank(Math.min(77, Math.max(0, Number(event.target.value) || 0)))} />
                          <button type="button" disabled={adminBusy}
                            onClick={() => void adminSetWeapon(selectedWeapon, adminRank)}>
                            {adminBusy ? "SAVING..." : "SET MASTERWORK"}
                          </button>
                        </div>
                        {adminError && <p role="alert">{adminError}</p>}
                      </div>
                    )}
                    {!selectedWeapon.owned?null:selectedWeapon.masterwork >= MAX_MASTERWORK ? (
                      <div className="weapon-masterwork-complete">
                        MAXIMUM MASTERWORK ACHIEVED
                      </div>
                    ) : (
                      <>
                        <div className="vault-rank-picker">
                          <label htmlFor="vault-rank-input">Ranks to masterwork</label>
                          <div className="vault-rank-picker-row">
                            <input aria-label="Masterwork ranks slider" type="range" min={1} max={remainingRanks}
                              value={safeRanks} disabled={masterworking}
                              onChange={event => setRequestedRanks(Number(event.target.value))} />
                            <input id="vault-rank-input" aria-label="Masterwork ranks amount" type="number" inputMode="numeric"
                              min={1} max={remainingRanks} value={safeRanks}
                              disabled={masterworking}
                              onChange={event => setRequestedRanks(Math.min(Math.max(1, Number(event.target.value) || 1), remainingRanks))} />
                          </div>
                          <p>Maximum affordable: <strong>{maxAffordableRanks}</strong> ranks · Target: <strong>{Math.min(MAX_MASTERWORK, selectedWeapon.masterwork + safeRanks)}/{MAX_MASTERWORK}</strong></p>
                        </div>
                        <div className="weapon-masterwork-next-cost">
                          <div className="weapon-masterwork-next-heading">
                            <span>MASTERWORK COSTS</span>
                            <strong>+{safeRanks} RANK{safeRanks === 1 ? "" : "S"}</strong>
                          </div>
                          <div className="weapon-masterwork-next-materials" role="list" aria-label="Masterwork material costs">
                            {["Glimmer", "Enhancement Core", "Enhancement Prism", "Ascendant Shard", "Ascendant Alloy"].map(name => {
                              const amount = selectedPreview?.cost[name] ?? 0;
                              const available = profile?.currencies?.[name] ?? profile?.upgradeMaterials?.[name] ?? 0;
                              return <div className="vault-rank-cost-row" role="listitem" key={name}>
                                {getMasterworkMaterialIcon(name) && <img src={getMasterworkMaterialIcon(name)} alt="" />}
                                <span>{name}</span>
                                <strong className={available < amount ? "weapon-masterwork-insufficient" : ""}>
                                  {available.toLocaleString()} / {amount.toLocaleString()}
                                </strong>
                              </div>;
                            })}
                          </div>
                          {!selectedPreview?.affordable && <p className="weapon-masterwork-unaffordable">Not enough materials for the selected ranks.</p>}
                        </div>
                        <button type="button" className="weapon-masterwork-upgrade vault-rank-confirm"
                          disabled={masterworking || !selectedPreview?.affordable}
                          onClick={() => void masterworkWeapon(safeRanks)}>
                          {masterworking ? "UPGRADING..." : `MASTERWORK +${safeRanks}`}
                        </button>
                        {masterworkError && (
                          <div className="weapon-masterwork-error">
                            {masterworkError}
                          </div>
                        )}
                      </>
                    )}
                  </section>
                </div>, document.body
              );

  if(simulator)return <div className="weapon-vault-screen"><TopBar/><main className="weapon-vault-page vault-projection-page"><a className="weapon-vault-back" href="/vault">‹ Vault</a><VaultProjection weapons={visibleWeapons} tokens={tokens} onSelect={weapon=>void selectWeaponForMasterwork(weapon)}/>{masterworkModal}</main></div>;

  const collection = (
            <section
              className={
                activityBanner
                  ? "weapon-vault-block weapon-vault-block-banner"
                  : "weapon-vault-block"
              }
              style={
                activityBanner
                  ? {
                      backgroundImage:
                        `linear-gradient(
                          180deg,
                          rgba(7, 9, 14, 0.58) 0%,
                          rgba(7, 9, 14, 0.78) 38%,
                          rgba(7, 9, 14, 0.95) 100%
                        ),
                        url("${activityBanner}")`,
                    }
                  : undefined
              }
            >
              <div className="weapon-vault-top">
                <button
                  type="button"
                  className="weapon-vault-back"
                  onClick={() =>
                    navigate(
                      `/vault/${category.slug}`,
                    )
                  }
                >
                  ‹ {category.name}
                </button>

                <span className="weapon-vault-eyebrow">
                  LEGENDARY VAULT
                </span>

                <div className="weapon-vault-heading">
                  <div>
                    <h1>
                      {
                        collectionName
                      }<ArsenalIcon kind="weapon" size="subpage"/>
                    </h1>

                    <p>
                      Weapon Collection · {collectionOwned}/{collectionTotal} UNLOCKED · {collectionMaxed}/{collectionTotal} MAXED
                    </p>
                  </div>


                </div>
              </div>

              <div
                className="weapon-vault-grid"
              >
                {visibleWeapons.length >
                0 ? (
                  visibleWeapons.map(
                    (weapon) => {
                      const maxed =
                        weapon.owned &&
                        weapon.masterwork >= MAX_MASTERWORK;

                      const itemClass = maxed
                        ? "weapon-vault-item weapon-vault-item-owned weapon-vault-item-maxed"
                        : weapon.owned
                          ? "weapon-vault-item weapon-vault-item-owned"
                          : "weapon-vault-item weapon-vault-item-locked";

                      return (
                        <div
                          key={
                            weapon.name
                          }
                          className={itemClass}
                          style={{ "--collection-mw-progress": `${weapon.owned ? Math.min(100, Math.max(0, weapon.masterwork / MAX_MASTERWORK * 100)) : 0}%` } as React.CSSProperties}
                          data-weapon-name={weapon.name}
                          role={weapon.owned || canManageVault || !!weapon.tokenCost ? "button" : undefined}
                          tabIndex={weapon.owned || canManageVault || !!weapon.tokenCost ? 0 : -1}
                          onClick={() => {
                            if (weapon.owned || canManageVault || !!weapon.tokenCost) {
                              void selectWeaponForMasterwork(weapon);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (
                              event.target === event.currentTarget &&
                              (weapon.owned || canManageVault || !!weapon.tokenCost) &&
                              (event.key === "Enter" || event.key === " ")
                            ) {
                              event.preventDefault();
                              void selectWeaponForMasterwork(weapon);
                            }
                          }}
                        >
                          {weapon.owned && onToggleFavorite && <button type="button" className={favorites.includes(weapon.name) ? 'vault-favorite-star active' : 'vault-favorite-star'}
                            aria-label={favorites.includes(weapon.name) ? `Remove ${weapon.name} from favorites` : `Favorite ${weapon.name}`}
                            title={favorites.includes(weapon.name) ? 'Remove favorite' : favorites.filter(name => /\((Adept|Timelost|Harrowed)\)\s*$/i.test(name) === /\((Adept|Timelost|Harrowed)\)\s*$/i.test(weapon.name)).length >= 4 ? 'Maximum 4 favorites in this tier' : 'Favorite weapon'}
                            disabled={!favorites.includes(weapon.name) && favorites.filter(name => /\((Adept|Timelost|Harrowed)\)\s*$/i.test(name) === /\((Adept|Timelost|Harrowed)\)\s*$/i.test(weapon.name)).length >= 4}
                            onClick={event => { event.stopPropagation(); void onToggleFavorite(weapon.name); }}>{favorites.includes(weapon.name) ? "★" : "☆"}</button>}
                          {!weapon.owned&&!!weapon.tokenCost&&<button type="button" className={"vault-token-cost"+(tokens<weapon.tokenCost?" unaffordable":"")} title={`Unlock for ${weapon.tokenCost} Weapon Tokens`} aria-label={`Buy ${weapon.name} for ${weapon.tokenCost} Tokens`} onClick={event=>{event.stopPropagation();void selectWeaponForMasterwork(weapon);}}><span className="vault-token-price"><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><b>{weapon.tokenCost}</b></span><small>BUY</small></button>}
                          <div className="weapon-vault-image-frame">
                            {weapon.image ? (
                              <img
                                src={
                                  weapon.image
                                }
                                alt={
                                  weapon.name
                                }
                                className="weapon-vault-image"
                                onError={fallbackWeaponIconOnError}
                              />
                            ) : (
                              <div className="weapon-vault-image-missing">
                                ?
                              </div>
                            )}

                            {!weapon.owned && (
                              <div
                                className="weapon-vault-lock-overlay"
                                aria-hidden="true"
                              />
                            )}
                          </div>

                          <div className="weapon-vault-item-info">
                            <strong>
                              {
                                weapon.name
                              }
                            </strong>

                            <span>
                              {weapon.owned
                                ? `MASTERWORK ${weapon.masterwork}/${MAX_MASTERWORK}`
                                : /\((Adept|Timelost|Harrowed)\)$/i.test(weapon.name) ? "ADEPT · NOT OWNED" : "NORMAL · NOT OWNED"}
                            </span>

                          </div>
                        </div>
                      );
                    },
                  )
                ) : (
                  <div className="weapon-vault-empty">
                    No weapons were found
                    for this collection.
                  </div>
                )}
              </div>

              {masterworkModal}
            </section>
  );

  if (embedded) return <div className="vault-embedded-collection">{collection}</div>;

  return (
    <div className="weapon-vault-screen">
      <TopBar />
      <div className="weapon-vault-page">
        <ArsenalLayout left={<VaultMaterials currencies={profile.currencies} upgradeMaterials={profile.upgradeMaterials} />}>
          <VaultTransition>{collection}</VaultTransition>
        </ArsenalLayout>
      </div>
    </div>
  );
}

export default WeaponVault;
