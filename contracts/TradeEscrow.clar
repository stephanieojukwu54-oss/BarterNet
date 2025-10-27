(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-TRADE-NOT-FOUND u101)
(define-constant ERR-INVALID-ASSET u102)
(define-constant ERR-TRADE-EXPIRED u103)
(define-constant ERR-ALREADY-CONFIRMED u104)
(define-constant ERR-INVALID-AMOUNT u105)
(define-constant ERR-INVALID-TIMESTAMP u106)
(define-constant ERR-DISPUTE-ALREADY-RAISED u107)
(define-constant ERR-INVALID-DISPUTE u108)
(define-constant ERR-INVALID-CONTRACT u109)
(define-constant ERR-TRADE-NOT-ACTIVE u110)
(define-constant MAX-TRADE-DURATION u1440)

(define-data-var next-trade-id uint u0)
(define-data-var authority-contract (optional principal) none)
(define-data-var dispute-resolution-contract (optional principal) none)

(define-map trades
  uint
  {
    initiator: principal,
    counterparty: principal,
    initiator-asset: (optional { contract: principal, token-id: uint }),
    counterparty-asset: (optional { contract: principal, token-id: uint }),
    initiator-amount: uint,
    counterparty-amount: uint,
    expiry: uint,
    initiator-confirmed: bool,
    counterparty-confirmed: bool,
    is-disputed: bool,
    status: (string-ascii 20),
    timestamp: uint
  }
)

(define-map trade-disputes
  uint
  {
    trade-id: uint,
    initiator-evidence: (string-utf8 256),
    counterparty-evidence: (string-utf8 256),
    resolution-status: (string-ascii 20),
    resolved-by: (optional principal),
    resolution-timestamp: uint
  }
)

(define-read-only (get-trade (trade-id uint))
  (map-get? trades trade-id)
)

(define-read-only (get-trade-dispute (trade-id uint))
  (map-get? trade-disputes trade-id)
)

(define-read-only (get-next-trade-id)
  (var-get next-trade-id)
)

(define-private (validate-principal (p principal))
  (if (not (is-eq p 'SP000000000000000000002Q6VF78))
    (ok true)
    (err ERR-NOT-AUTHORIZED)
  )
)

(define-private (validate-asset (asset (optional { contract: principal, token-id: uint })))
  (match asset
    some-asset
      (if (and (not (is-eq (get contract some-asset) 'SP000000000000000000002Q6VF78)) (> (get token-id some-asset) u0))
        (ok true)
        (err ERR-INVALID-ASSET)
      )
    (ok true)
  )
)

(define-private (validate-amount (amount uint))
  (if (> amount u0)
    (ok true)
    (err ERR-INVALID-AMOUNT)
  )
)

(define-private (validate-timestamp (ts uint))
  (if (>= ts block-height)
    (ok true)
    (err ERR-INVALID-TIMESTAMP)
  )
)

(define-public (set-authority-contract (contract-principal principal))
  (begin
    (try! (validate-principal contract-principal))
    (asserts! (is-none (var-get authority-contract)) (err ERR-NOT-AUTHORIZED))
    (var-set authority-contract (some contract-principal))
    (ok true)
  )
)

(define-public (set-dispute-resolution-contract (contract-principal principal))
  (begin
    (try! (validate-principal contract-principal))
    (asserts! (is-none (var-get dispute-resolution-contract)) (err ERR-NOT-AUTHORIZED))
    (var-set dispute-resolution-contract (some contract-principal))
    (ok true)
  )
)

(define-public (initiate-trade
  (counterparty principal)
  (initiator-asset (optional { contract: principal, token-id: uint }))
  (counterparty-asset (optional { contract: principal, token-id: uint }))
  (initiator-amount uint)
  (counterparty-amount uint)
  (expiry uint)
)
  (let
    (
      (trade-id (var-get next-trade-id))
      (current-time block-height)
    )
    (try! (validate-principal counterparty))
    (try! (validate-asset initiator-asset))
    (try! (validate-asset counterparty-asset))
    (try! (validate-amount initiator-amount))
    (try! (validate-amount counterparty-amount))
    (try! (validate-timestamp expiry))
    (asserts! (<= (- expiry current-time) MAX-TRADE-DURATION) (err ERR-TRADE-EXPIRED))
    (asserts! (is-some (var-get authority-contract)) (err ERR-NOT-AUTHORIZED))
    (match initiator-asset
      asset
        (try! (contract-call? (get contract asset) transfer (get token-id asset) tx-sender (as-contract tx-sender)))
      true
    )
    (map-set trades trade-id
      {
        initiator: tx-sender,
        counterparty: counterparty,
        initiator-asset: initiator-asset,
        counterparty-asset: counterparty-asset,
        initiator-amount: initiator-amount,
        counterparty-amount: counterparty-amount,
        expiry: expiry,
        initiator-confirmed: false,
        counterparty-confirmed: false,
        is-disputed: false,
        status: "active",
        timestamp: current-time
      }
    )
    (var-set next-trade-id (+ trade-id u1))
    (print { event: "trade-initiated", trade-id: trade-id })
    (ok trade-id)
  )
)

(define-public (confirm-trade (trade-id uint))
  (let
    (
      (trade (unwrap! (map-get? trades trade-id) (err ERR-TRADE-NOT-FOUND)))
      (current-time block-height)
    )
    (asserts! (is-eq (get status trade) "active") (err ERR-TRADE-NOT-ACTIVE))
    (asserts! (<= current-time (get expiry trade)) (err ERR-TRADE-EXPIRED))
    (asserts! (or (is-eq tx-sender (get initiator trade)) (is-eq tx-sender (get counterparty trade))) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (get is-disputed trade)) (err ERR-DISPUTE-ALREADY-RAISED))
    (if (is-eq tx-sender (get initiator trade))
      (asserts! (not (get initiator-confirmed trade)) (err ERR-ALREADY-CONFIRMED))
      (asserts! (not (get counterparty-confirmed trade)) (err ERR-ALREADY-CONFIRMED))
    )
    (if (is-eq tx-sender (get initiator trade))
      (map-set trades trade-id (merge trade { initiator-confirmed: true }))
      (map-set trades trade-id (merge trade { counterparty-confirmed: true }))
    )
    (if (and (get initiator-confirmed trade) (get counterparty-confirmed trade))
      (begin
        (match (get initiator-asset trade)
          initiator-asset
            (try! (as-contract (contract-call? (get contract initiator-asset) transfer (get token-id initiator-asset) (as-contract tx-sender) (get counterparty trade))))
          true
        )
        (match (get counterparty-asset trade)
          counterparty-asset
            (try! (as-contract (contract-call? (get contract counterparty-asset) transfer (get token-id counterparty-asset) (as-contract tx-sender) (get initiator trade))))
          true
        )
        (map-set trades trade-id (merge trade { status: "completed" }))
        (print { event: "trade-completed", trade-id: trade-id })
      )
      true
    )
    (ok true)
  )
)

(define-public (cancel-trade (trade-id uint))
  (let
    (
      (trade (unwrap! (map-get? trades trade-id) (err ERR-TRADE-NOT-FOUND)))
    )
    (asserts! (is-eq (get status trade) "active") (err ERR-TRADE-NOT-ACTIVE))
    (asserts! (is-eq tx-sender (get initiator trade)) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (get is-disputed trade)) (err ERR-DISPUTE-ALREADY-RAISED))
    (match (get initiator-asset trade)
      asset
        (try! (as-contract (contract-call? (get contract asset) transfer (get token-id asset) (as-contract tx-sender) (get initiator trade))))
      true
    )
    (map-set trades trade-id (merge trade { status: "canceled" }))
    (print { event: "trade-canceled", trade-id: trade-id })
    (ok true)
  )
)

(define-public (raise-dispute (trade-id uint) (evidence (string-utf8 256)))
  (let
    (
      (trade (unwrap! (map-get? trades trade-id) (err ERR-TRADE-NOT-FOUND)))
      (dispute-resolution (unwrap! (var-get dispute-resolution-contract) (err ERR-INVALID-CONTRACT)))
    )
    (asserts! (is-eq (get status trade) "active") (err ERR-TRADE-NOT-ACTIVE))
    (asserts! (or (is-eq tx-sender (get initiator trade)) (is-eq tx-sender (get counterparty trade))) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (get is-disputed trade)) (err ERR-DISPUTE-ALREADY-RAISED))
    (map-set trades trade-id (merge trade { is-disputed: true }))
    (map-set trade-disputes trade-id
      {
        trade-id: trade-id,
        initiator-evidence: (if (is-eq tx-sender (get initiator trade)) evidence u""),
        counterparty-evidence: (if (is-eq tx-sender (get counterparty trade)) evidence u""),
        resolution-status: "pending",
        resolved-by: none,
        resolution-timestamp: u0
      }
    )
    (print { event: "dispute-raised", trade-id: trade-id })
    (ok true)
  )
)

(define-public (resolve-dispute (trade-id uint) (winner principal))
  (let
    (
      (trade (unwrap! (map-get? trades trade-id) (err ERR-TRADE-NOT-FOUND)))
      (dispute (unwrap! (map-get? trade-disputes trade-id) (err ERR-INVALID-DISPUTE)))
      (dispute-resolution (unwrap! (var-get dispute-resolution-contract) (err ERR-INVALID-CONTRACT)))
    )
    (asserts! (is-eq tx-sender dispute-resolution) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get resolution-status dispute) "pending") (err ERR-INVALID-DISPUTE))
    (asserts! (or (is-eq winner (get initiator trade)) (is-eq winner (get counterparty trade))) (err ERR-NOT-AUTHORIZED))
    (match (get initiator-asset trade)
      initiator-asset
        (try! (as-contract (contract-call? (get contract initiator-asset) transfer (get token-id initiator-asset) (as-contract tx-sender) winner)))
      true
    )
    (match (get counterparty-asset trade)
      counterparty-asset
        (try! (as-contract (contract-call? (get contract counterparty-asset) transfer (get token-id counterparty-asset) (as-contract tx-sender) winner)))
      true
    )
    (map-set trades trade-id (merge trade { status: "resolved" }))
    (map-set trade-disputes trade-id
      (merge dispute
        {
          resolution-status: "resolved",
          resolved-by: (some tx-sender),
          resolution-timestamp: block-height
        }
      )
    )
    (print { event: "dispute-resolved", trade-id: trade-id, winner: winner })
    (ok true)
  )
)