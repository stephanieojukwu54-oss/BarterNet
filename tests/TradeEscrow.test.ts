import { describe, it, expect, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_TRADE_NOT_FOUND = 101;
const ERR_INVALID_ASSET = 102;
const ERR_TRADE_EXPIRED = 103;
const ERR_ALREADY_CONFIRMED = 104;
const ERR_INVALID_AMOUNT = 105;
const ERR_INVALID_TIMESTAMP = 106;
const ERR_DISPUTE_ALREADY_RAISED = 107;
const ERR_INVALID_DISPUTE = 108;
const ERR_INVALID_CONTRACT = 109;
const ERR_TRADE_NOT_ACTIVE = 110;

interface Asset {
  contract: string;
  tokenId: number;
}

interface Trade {
  initiator: string;
  counterparty: string;
  initiatorAsset: Asset | null;
  counterpartyAsset: Asset | null;
  initiatorAmount: number;
  counterpartyAmount: number;
  expiry: number;
  initiatorConfirmed: boolean;
  counterpartyConfirmed: boolean;
  isDisputed: boolean;
  status: string;
  timestamp: number;
}

interface TradeDispute {
  tradeId: number;
  initiatorEvidence: string;
  counterpartyEvidence: string;
  resolutionStatus: string;
  resolvedBy: string | null;
  resolutionTimestamp: number;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class TradeEscrowMock {
  state: {
    nextTradeId: number;
    authorityContract: string | null;
    disputeResolutionContract: string | null;
    trades: Map<number, Trade>;
    tradeDisputes: Map<number, TradeDispute>;
    transfers: Array<{ tokenId: number; from: string; to: string }>;
  } = {
    nextTradeId: 0,
    authorityContract: null,
    disputeResolutionContract: null,
    trades: new Map(),
    tradeDisputes: new Map(),
    transfers: [],
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  authorities: Set<string> = new Set(["ST1TEST"]);
  disputeResolution: string = "ST3DISPUTE";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextTradeId: 0,
      authorityContract: null,
      disputeResolutionContract: null,
      trades: new Map(),
      tradeDisputes: new Map(),
      transfers: [],
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.authorities = new Set(["ST1TEST"]);
    this.disputeResolution = "ST3DISPUTE";
  }

  validatePrincipal(principal: string): Result<boolean> {
    return principal !== "SP000000000000000000002Q6VF78"
      ? { ok: true, value: true }
      : { ok: false, value: false };
  }

  validateAsset(asset: Asset | null): Result<boolean> {
    if (!asset) return { ok: true, value: true };
    if (
      asset.contract !== "SP000000000000000000002Q6VF78" &&
      asset.tokenId > 0
    ) {
      return { ok: true, value: true };
    }
    return { ok: false, value: false };
  }

  validateAmount(amount: number): Result<boolean> {
    return amount > 0 ? { ok: true, value: true } : { ok: false, value: false };
  }

  validateTimestamp(timestamp: number): Result<boolean> {
    return timestamp >= this.blockHeight
      ? { ok: true, value: true }
      : { ok: false, value: false };
  }

  setAuthorityContract(contractPrincipal: string): Result<boolean> {
    if (!this.validatePrincipal(contractPrincipal).value) {
      return { ok: false, value: false };
    }
    if (this.state.authorityContract !== null) {
      return { ok: false, value: false };
    }
    this.state.authorityContract = contractPrincipal;
    return { ok: true, value: true };
  }

  setDisputeResolutionContract(contractPrincipal: string): Result<boolean> {
    if (!this.validatePrincipal(contractPrincipal).value) {
      return { ok: false, value: false };
    }
    if (this.state.disputeResolutionContract !== null) {
      return { ok: false, value: false };
    }
    this.state.disputeResolutionContract = contractPrincipal;
    return { ok: true, value: true };
  }

  initiateTrade(
    counterparty: string,
    initiatorAsset: Asset | null,
    counterpartyAsset: Asset | null,
    initiatorAmount: number,
    counterpartyAmount: number,
    expiry: number
  ): Result<number> {
    if (!this.validatePrincipal(counterparty).value) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (!this.validateAsset(initiatorAsset).value) {
      return { ok: false, value: ERR_INVALID_ASSET };
    }
    if (!this.validateAsset(counterpartyAsset).value) {
      return { ok: false, value: ERR_INVALID_ASSET };
    }
    if (!this.validateAmount(initiatorAmount).value) {
      return { ok: false, value: ERR_INVALID_AMOUNT };
    }
    if (!this.validateAmount(counterpartyAmount).value) {
      return { ok: false, value: ERR_INVALID_AMOUNT };
    }
    if (!this.validateTimestamp(expiry).value) {
      return { ok: false, value: ERR_INVALID_TIMESTAMP };
    }
    if (expiry - this.blockHeight > 1440) {
      return { ok: false, value: ERR_TRADE_EXPIRED };
    }
    if (!this.state.authorityContract) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (initiatorAsset) {
      this.state.transfers.push({
        tokenId: initiatorAsset.tokenId,
        from: this.caller,
        to: "contract",
      });
    }
    const tradeId = this.state.nextTradeId;
    this.state.trades.set(tradeId, {
      initiator: this.caller,
      counterparty,
      initiatorAsset,
      counterpartyAsset,
      initiatorAmount,
      counterpartyAmount,
      expiry,
      initiatorConfirmed: false,
      counterpartyConfirmed: false,
      isDisputed: false,
      status: "active",
      timestamp: this.blockHeight,
    });
    this.state.nextTradeId++;
    return { ok: true, value: tradeId };
  }

  confirmTrade(tradeId: number): Result<boolean> {
    const trade = this.state.trades.get(tradeId);
    if (!trade) return { ok: false, value: ERR_TRADE_NOT_FOUND };
    if (trade.status !== "active") {
      return { ok: false, value: ERR_TRADE_NOT_ACTIVE };
    }
    if (this.blockHeight > trade.expiry) {
      return { ok: false, value: ERR_TRADE_EXPIRED };
    }
    if (
      this.caller !== trade.initiator &&
      this.caller !== trade.counterparty
    ) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (trade.isDisputed) {
      return { ok: false, value: ERR_DISPUTE_ALREADY_RAISED };
    }
    if (this.caller === trade.initiator && trade.initiatorConfirmed) {
      return { ok: false, value: ERR_ALREADY_CONFIRMED };
    }
    if (this.caller === trade.counterparty && trade.counterpartyConfirmed) {
      return { ok: false, value: ERR_ALREADY_CONFIRMED };
    }
    if (this.caller === trade.initiator) {
      trade.initiatorConfirmed = true;
    } else {
      trade.counterpartyConfirmed = true;
    }
    if (trade.initiatorConfirmed && trade.counterpartyConfirmed) {
      if (trade.initiatorAsset) {
        this.state.transfers.push({
          tokenId: trade.initiatorAsset.tokenId,
          from: "contract",
          to: trade.counterparty,
        });
      }
      if (trade.counterpartyAsset) {
        this.state.transfers.push({
          tokenId: trade.counterpartyAsset.tokenId,
          from: "contract",
          to: trade.initiator,
        });
      }
      trade.status = "completed";
    }
    this.state.trades.set(tradeId, trade);
    return { ok: true, value: true };
  }

  cancelTrade(tradeId: number): Result<boolean> {
    const trade = this.state.trades.get(tradeId);
    if (!trade) return { ok: false, value: ERR_TRADE_NOT_FOUND };
    if (trade.status !== "active") {
      return { ok: false, value: ERR_TRADE_NOT_ACTIVE };
    }
    if (this.caller !== trade.initiator) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (trade.isDisputed) {
      return { ok: false, value: ERR_DISPUTE_ALREADY_RAISED };
    }
    if (trade.initiatorAsset) {
      this.state.transfers.push({
        tokenId: trade.initiatorAsset.tokenId,
        from: "contract",
        to: trade.initiator,
      });
    }
    trade.status = "canceled";
    this.state.trades.set(tradeId, trade);
    return { ok: true, value: true };
  }

  raiseDispute(tradeId: number, evidence: string): Result<boolean> {
    const trade = this.state.trades.get(tradeId);
    if (!trade) return { ok: false, value: ERR_TRADE_NOT_FOUND };
    if (trade.status !== "active") {
      return { ok: false, value: ERR_TRADE_NOT_ACTIVE };
    }
    if (
      this.caller !== trade.initiator &&
      this.caller !== trade.counterparty
    ) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (trade.isDisputed) {
      return { ok: false, value: ERR_DISPUTE_ALREADY_RAISED };
    }
    if (!this.state.disputeResolutionContract) {
      return { ok: false, value: ERR_INVALID_CONTRACT };
    }
    trade.isDisputed = true;
    this.state.trades.set(tradeId, trade);
    this.state.tradeDisputes.set(tradeId, {
      tradeId,
      initiatorEvidence: this.caller === trade.initiator ? evidence : "",
      counterpartyEvidence: this.caller === trade.counterparty ? evidence : "",
      resolutionStatus: "pending",
      resolvedBy: null,
      resolutionTimestamp: 0,
    });
    return { ok: true, value: true };
  }

  resolveDispute(tradeId: number, winner: string): Result<boolean> {
    const trade = this.state.trades.get(tradeId);
    if (!trade) return { ok: false, value: ERR_TRADE_NOT_FOUND };
    const dispute = this.state.tradeDisputes.get(tradeId);
    if (!dispute) return { ok: false, value: ERR_INVALID_DISPUTE };
    if (!this.state.disputeResolutionContract) {
      return { ok: false, value: ERR_INVALID_CONTRACT };
    }
    if (this.caller !== this.state.disputeResolutionContract) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (dispute.resolutionStatus !== "pending") {
      return { ok: false, value: ERR_INVALID_DISPUTE };
    }
    if (winner !== trade.initiator && winner !== trade.counterparty) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (trade.initiatorAsset) {
      this.state.transfers.push({
        tokenId: trade.initiatorAsset.tokenId,
        from: "contract",
        to: winner,
      });
    }
    if (trade.counterpartyAsset) {
      this.state.transfers.push({
        tokenId: trade.counterpartyAsset.tokenId,
        from: "contract",
        to: winner,
      });
    }
    trade.status = "resolved";
    this.state.trades.set(tradeId, trade);
    dispute.resolutionStatus = "resolved";
    dispute.resolvedBy = this.caller;
    dispute.resolutionTimestamp = this.blockHeight;
    this.state.tradeDisputes.set(tradeId, dispute);
    return { ok: true, value: true };
  }

  getTrade(tradeId: number): Trade | null {
    return this.state.trades.get(tradeId) || null;
  }

  getTradeDispute(tradeId: number): TradeDispute | null {
    return this.state.tradeDisputes.get(tradeId) || null;
  }

  getNextTradeId(): Result<number> {
    return { ok: true, value: this.state.nextTradeId };
  }
}

describe("TradeEscrow", () => {
  let contract: TradeEscrowMock;

  beforeEach(() => {
    contract = new TradeEscrowMock();
    contract.reset();
  });

  it("initiates trade successfully", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.initiateTrade(
      "ST2COUNTER",
      { contract: "ST4ASSET", tokenId: 1 },
      { contract: "ST5ASSET", tokenId: 2 },
      100,
      200,
      1000
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const trade = contract.getTrade(0);
    expect(trade?.initiator).toBe("ST1TEST");
    expect(trade?.counterparty).toBe("ST2COUNTER");
    expect(trade?.initiatorAsset).toEqual({ contract: "ST4ASSET", tokenId: 1 });
    expect(trade?.counterpartyAsset).toEqual({ contract: "ST5ASSET", tokenId: 2 });
    expect(trade?.initiatorAmount).toBe(100);
    expect(trade?.counterpartyAmount).toBe(200);
    expect(trade?.expiry).toBe(1000);
    expect(trade?.status).toBe("active");
    expect(contract.state.transfers).toEqual([
      { tokenId: 1, from: "ST1TEST", to: "contract" },
    ]);
  });

  it("rejects trade with invalid principal", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.initiateTrade(
      "SP000000000000000000002Q6VF78",
      null,
      null,
      100,
      200,
      1000
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects trade with invalid asset", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.initiateTrade(
      "ST2COUNTER",
      { contract: "SP000000000000000000002Q6VF78", tokenId: 1 },
      null,
      100,
      200,
      1000
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_ASSET);
  });

  it("rejects trade with invalid amount", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      0,
      200,
      1000
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_AMOUNT);
  });

  it("rejects trade with expired timestamp", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.blockHeight = 1000;
    const result = contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      999
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TIMESTAMP);
  });

  it("rejects trade exceeding max duration", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1441
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TRADE_EXPIRED);
  });

  it("confirms trade successfully", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.initiateTrade(
      "ST2COUNTER",
      { contract: "ST4ASSET", tokenId: 1 },
      { contract: "ST5ASSET", tokenId: 2 },
      100,
      200,
      1000
    );
    contract.caller = "ST2COUNTER";
    const result = contract.confirmTrade(0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const trade = contract.getTrade(0);
    expect(trade?.counterpartyConfirmed).toBe(true);
    contract.caller = "ST1TEST";
    contract.confirmTrade(0);
    expect(trade?.initiatorConfirmed).toBe(true);
    expect(trade?.status).toBe("completed");
    expect(contract.state.transfers).toEqual([
      { tokenId: 1, from: "ST1TEST", to: "contract" },
      { tokenId: 1, from: "contract", to: "ST2COUNTER" },
      { tokenId: 2, from: "contract", to: "ST1TEST" },
    ]);
  });

  it("rejects confirm for non-existent trade", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.confirmTrade(99);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TRADE_NOT_FOUND);
  });

  it("rejects confirm for non-active trade", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1000
    );
    contract.cancelTrade(0);
    const result = contract.confirmTrade(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TRADE_NOT_ACTIVE);
  });
  
  it("rejects already confirmed trade", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1000
    );
    contract.confirmTrade(0);
    const result = contract.confirmTrade(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_CONFIRMED);
  });

  it("cancels trade successfully", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.initiateTrade(
      "ST2COUNTER",
      { contract: "ST4ASSET", tokenId: 1 },
      null,
      100,
      200,
      1000
    );
    const result = contract.cancelTrade(0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const trade = contract.getTrade(0);
    expect(trade?.status).toBe("canceled");
    expect(contract.state.transfers).toEqual([
      { tokenId: 1, from: "ST1TEST", to: "contract" },
      { tokenId: 1, from: "contract", to: "ST1TEST" },
    ]);
  });

  it("rejects cancel for non-existent trade", () => {
    contract.setAuthorityContract("ST2AUTH");
    const result = contract.cancelTrade(99);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TRADE_NOT_FOUND);
  });

  it("rejects cancel by non-initiator", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1000
    );
    contract.caller = "ST2COUNTER";
    const result = contract.cancelTrade(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("raises dispute successfully", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.setDisputeResolutionContract("ST3DISPUTE");
    contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1000
    );
    const result = contract.raiseDispute(0, "Evidence text");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const trade = contract.getTrade(0);
    expect(trade?.isDisputed).toBe(true);
    const dispute = contract.getTradeDispute(0);
    expect(dispute?.initiatorEvidence).toBe("Evidence text");
    expect(dispute?.resolutionStatus).toBe("pending");
  });

  it("rejects dispute for non-existent trade", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.setDisputeResolutionContract("ST3DISPUTE");
    const result = contract.raiseDispute(99, "Evidence text");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TRADE_NOT_FOUND);
  });

  it("rejects dispute without dispute resolution contract", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1000
    );
    const result = contract.raiseDispute(0, "Evidence text");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_CONTRACT);
  });

  it("resolves dispute successfully", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.setDisputeResolutionContract("ST3DISPUTE");
    contract.initiateTrade(
      "ST2COUNTER",
      { contract: "ST4ASSET", tokenId: 1 },
      { contract: "ST5ASSET", tokenId: 2 },
      100,
      200,
      1000
    );
    contract.raiseDispute(0, "Evidence text");
    contract.caller = "ST3DISPUTE";
    const result = contract.resolveDispute(0, "ST1TEST");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const trade = contract.getTrade(0);
    expect(trade?.status).toBe("resolved");
    const dispute = contract.getTradeDispute(0);
    expect(dispute?.resolutionStatus).toBe("resolved");
    expect(dispute?.resolvedBy).toBe("ST3DISPUTE");
    expect(contract.state.transfers).toEqual([
      { tokenId: 1, from: "ST1TEST", to: "contract" },
      { tokenId: 1, from: "contract", to: "ST1TEST" },
      { tokenId: 2, from: "contract", to: "ST1TEST" },
    ]);
  });

  it("rejects dispute resolution by unauthorized caller", () => {
    contract.setAuthorityContract("ST2AUTH");
    contract.setDisputeResolutionContract("ST3DISPUTE");
    contract.initiateTrade(
      "ST2COUNTER",
      null,
      null,
      100,
      200,
      1000
    );
    contract.raiseDispute(0, "Evidence text");
    contract.caller = "ST4FAKE";
    const result = contract.resolveDispute(0, "ST1TEST");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });
});