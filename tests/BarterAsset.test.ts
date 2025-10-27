// tests/barter-asset.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import {
  Cl,
  clarityBitcoinContract,
  uintCV,
  stringUtf8CV,
  someCV,
  noneCV,
  tupleCV,
  listCV,
} from "@stacks/transactions";

const contractName = "barter-asset";
const ERR_NOT_AUTHORIZED = 100;
const ERR_ASSET_NOT_FOUND = 101;
const ERR_INVALID_DESCRIPTION = 102;
const ERR_INVALID_VALUE = 103;
const ERR_INVALID_CATEGORY = 104;
const ERR_INVALID_LOCATION = 105;
const ERR_ASSET_LOCKED = 106;
const ERR_INVALID_EXPIRY = 107;
const ERR_ASSET_EXPIRED = 108;
const ERR_INVALID_STATUS = 109;

interface Asset {
  owner: string;
  description: string;
  value: bigint;
  category: string;
  location: string;
  status: string;
  expiry: { type: "some"; value: bigint } | { type: "none" };
  "created-at": bigint;
  "metadata-uri": { type: "some"; value: string } | { type: "none" };
}

interface HistoryEntry {
  timestamp: bigint;
  action: string;
  actor: string;
  details: string;
}

class BarterAssetMock {
  state: {
    assetNonce: bigint;
    assets: Map<bigint, Asset>;
    historyNonce: bigint;
    assetHistory: Map<string, HistoryEntry>;
    nftOwners: Map<bigint, string>;
  } = {
    assetNonce: 0n,
    assets: new Map(),
    historyNonce: 0n,
    assetHistory: new Map(),
    nftOwners: new Map(),
  };

  blockHeight: bigint = 100n;
  caller: string = "ST1TESTCALLER";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      assetNonce: 0n,
      assets: new Map(),
      historyNonce: 0n,
      assetHistory: new Map(),
      nftOwners: new Map(),
    };
    this.blockHeight = 100n;
    this.caller = "ST1TESTCALLER";
  }

  mintAsset(
    description: string,
    value: bigint,
    category: string,
    location: string,
    expiry: bigint | null,
    metadataUri: string | null
  ): { ok: boolean; value: bigint | number } {
    if (!description || description.length > 256) return { ok: false, value: ERR_INVALID_DESCRIPTION };
    if (value <= 0n) return { ok: false, value: ERR_INVALID_VALUE };
    if (!["food", "labor", "tools", "shelter", "transport", "education", "health"].includes(category))
      return { ok: false, value: ERR_INVALID_CATEGORY };
    if (!location || location.length > 100) return { ok: false, value: ERR_INVALID_LOCATION };
    if (expiry !== null && expiry < this.blockHeight) return { ok: false, value: ERR_INVALID_EXPIRY };

    const assetId = this.state.assetNonce;
    const asset: Asset = {
      owner: this.caller,
      description,
      value,
      category,
      location,
      status: "available",
      expiry: expiry === null ? { type: "none" } : { type: "some", value: expiry },
      "created-at": this.blockHeight,
      "metadata-uri": metadataUri === null ? { type: "none" } : { type: "some", value: metadataUri },
    };

    this.state.assets.set(assetId, asset);
    this.state.nftOwners.set(assetId, this.caller);
    this.addHistory(assetId, "minted", "Asset created and tokenized");
    this.state.assetNonce += 1n;
    return { ok: true, value: assetId };
  }

  updateAsset(
    assetId: bigint,
    description: string,
    value: bigint,
    location: string,
    expiry: bigint | null
  ): { ok: boolean; value: boolean | number } {
    const asset = this.state.assets.get(assetId);
    if (!asset) return { ok: false, value: ERR_ASSET_NOT_FOUND };
    if (asset.owner !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (asset.status !== "available") return { ok: false, value: ERR_ASSET_LOCKED };
    if (!description || description.length > 256) return { ok: false, value: ERR_INVALID_DESCRIPTION };
    if (value <= 0n) return { ok: false, value: ERR_INVALID_VALUE };
    if (!location || location.length > 100) return { ok: false, value: ERR_INVALID_LOCATION };
    if (expiry !== null && expiry < this.blockHeight) return { ok: false, value: ERR_INVALID_EXPIRY };

    const updated: Asset = {
      ...asset,
      description,
      value,
      location,
      expiry: expiry === null ? { type: "none" } : { type: "some", value: expiry },
    };
    this.state.assets.set(assetId, updated);
    this.addHistory(assetId, "updated", "Asset details modified");
    return { ok: true, value: true };
  }

  setAssetStatus(assetId: bigint, newStatus: string): { ok: boolean; value: boolean | number } {
    const asset = this.state.assets.get(assetId);
    if (!asset) return { ok: false, value: ERR_ASSET_NOT_FOUND };
    if (asset.owner !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!["available", "in-trade", "delivered", "disputed"].includes(newStatus))
      return { ok: false, value: ERR_INVALID_STATUS };
    if (asset.expiry.type === "some" && asset.expiry.value < this.blockHeight)
      return { ok: false, value: ERR_ASSET_EXPIRED };

    const updated = { ...asset, status: newStatus };
    this.state.assets.set(assetId, updated);
    this.addHistory(assetId, newStatus, "Status changed");
    return { ok: true, value: true };
  }

  transferAsset(assetId: bigint, recipient: string): { ok: boolean; value: boolean | number } {
    const asset = this.state.assets.get(assetId);
    if (!asset) return { ok: false, value: ERR_ASSET_NOT_FOUND };
    if (asset.owner !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (asset.status === "in-trade") return { ok: false, value: ERR_ASSET_LOCKED };

    const updated = { ...asset, owner: recipient };
    this.state.assets.set(assetId, updated);
    this.state.nftOwners.set(assetId, recipient);
    this.addHistory(assetId, "transferred", "Ownership transferred");
    return { ok: true, value: true };
  }

  burnAsset(assetId: bigint): { ok: boolean; value: boolean | number } {
    const asset = this.state.assets.get(assetId);
    if (!asset) return { ok: false, value: ERR_ASSET_NOT_FOUND };
    if (asset.owner !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (asset.status !== "available") return { ok: false, value: ERR_ASSET_LOCKED };

    this.state.assets.delete(assetId);
    this.state.nftOwners.delete(assetId);
    this.addHistory(assetId, "burned", "Asset permanently removed");
    return { ok: true, value: true };
  }

  getAsset(assetId: bigint): Asset | null {
    return this.state.assets.get(assetId) || null;
  }

  getAssetOwner(assetId: bigint): { ok: boolean; value: string | number } {
    const owner = this.state.nftOwners.get(assetId);
    return owner ? { ok: true, value: owner } : { ok: false, value: ERR_ASSET_NOT_FOUND };
  }

  private addHistory(assetId: bigint, action: string, details: string): void {
    const key = `${assetId}-${this.state.historyNonce}`;
    this.state.assetHistory.set(key, {
      timestamp: this.blockHeight,
      action,
      actor: this.caller,
      details,
    });
    this.state.historyNonce += 1n;
  }
}

describe("BarterAsset", () => {
  let mock: BarterAssetMock;

  beforeEach(() => {
    mock = new BarterAssetMock();
    mock.reset();
  });

  it("mints a new asset successfully", () => {
    const result = mock.mintAsset("10kg rice", 500n, "food", "Village A", null, "ipfs://Qm...");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0n);

    const asset = mock.getAsset(0n);
    expect(asset?.description).toBe("10kg rice");
    expect(asset?.value).toBe(500n);
    expect(asset?.category).toBe("food");
    expect(asset?.location).toBe("Village A");
    expect(asset?.status).toBe("available");
    expect(asset?.owner).toBe("ST1TESTCALLER");
  });

  it("rejects mint with invalid description", () => {
    const result = mock.mintAsset("", 500n, "food", "Village A", null, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_DESCRIPTION);
  });

  it("rejects mint with zero value", () => {
    const result = mock.mintAsset("10kg rice", 0n, "food", "Village A", null, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_VALUE);
  });

  it("rejects mint with invalid category", () => {
    const result = mock.mintAsset("10kg rice", 500n, "invalid", "Village A", null, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_CATEGORY);
  });

  it("rejects mint with expired expiry", () => {
    const result = mock.mintAsset("10kg rice", 500n, "food", "Village A", 50n, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_EXPIRY);
  });

  it("updates asset details successfully", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    const result = mock.updateAsset(0n, "15kg rice", 750n, "Village B", 200n);
    expect(result.ok).toBe(true);

    const asset = mock.getAsset(0n);
    expect(asset?.description).toBe("15kg rice");
    expect(asset?.value).toBe(750n);
    expect(asset?.location).toBe("Village B");
    expect(asset?.expiry).toEqual({ type: "some", value: 200n });
  });

  it("rejects update by non-owner", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    mock.caller = "ST2HACKER";
    const result = mock.updateAsset(0n, "Stolen", 1000n, "Village X", null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects update when asset is in-trade", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    mock.setAssetStatus(0n, "in-trade");
    const result = mock.updateAsset(0n, "Updated", 600n, "Village B", null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ASSET_LOCKED);
  });

  it("sets asset status successfully", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", 200n, null);
    const result = mock.setAssetStatus(0n, "in-trade");
    expect(result.ok).toBe(true);

    const asset = mock.getAsset(0n);
    expect(asset?.status).toBe("in-trade");
  });

  it("rejects invalid status", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    const result = mock.setAssetStatus(0n, "invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_STATUS);
  });

  it("transfers ownership successfully", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    const result = mock.transferAsset(0n, "ST2RECIPIENT");
    expect(result.ok).toBe(true);

    const owner = mock.getAssetOwner(0n);
    expect(owner.ok).toBe(true);
    expect(owner.value).toBe("ST2RECIPIENT");

    const asset = mock.getAsset(0n);
    expect(asset?.owner).toBe("ST2RECIPIENT");
  });

  it("rejects transfer when in-trade", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    mock.setAssetStatus(0n, "in-trade");
    const result = mock.transferAsset(0n, "ST2RECIPIENT");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ASSET_LOCKED);
  });

  it("burns asset successfully", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    const result = mock.burnAsset(0n);
    expect(result.ok).toBe(true);

    const asset = mock.getAsset(0n);
    expect(asset).toBeNull();
  });

  it("rejects burn when not available", () => {
    mock.mintAsset("10kg rice", 500n, "food", "Village A", null, null);
    mock.setAssetStatus(0n, "in-trade");
    const result = mock.burnAsset(0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ASSET_LOCKED);
  });

  it("generates correct next asset ID", () => {
    mock.mintAsset("Asset 1", 100n, "tools", "Loc1", null, null);
    mock.mintAsset("Asset 2", 200n, "labor", "Loc2", null, null);
    expect(mock.state.assetNonce).toBe(2n);
  });
});