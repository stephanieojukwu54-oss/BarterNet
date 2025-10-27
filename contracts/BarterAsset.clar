;; barter-asset.clar
(define-non-fungible-token barter-asset uint)

(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-ASSET-NOT-FOUND u101)
(define-constant ERR-INVALID-DESCRIPTION u102)
(define-constant ERR-INVALID-VALUE u103)
(define-constant ERR-INVALID-CATEGORY u104)
(define-constant ERR-INVALID-LOCATION u105)
(define-constant ERR-ASSET-LOCKED u106)
(define-constant ERR-INVALID-EXPIRY u107)
(define-constant ERR-ASSET-EXPIRED u108)
(define-constant ERR-INVALID-STATUS u109)
(define-constant ERR-INVALID-METADATA u110)

(define-data-var asset-nonce uint u0)

(define-map assets
  uint
  {
    owner: principal,
    description: (string-utf8 256),
    value: uint,
    category: (string-utf8 50),
    location: (string-utf8 100),
    status: (string-utf8 20),
    expiry: (optional uint),
    created-at: uint,
    metadata-uri: (optional (string-ascii 256))
  }
)

(define-map asset-history
  { asset-id: uint, entry-id: uint }
  {
    timestamp: uint,
    action: (string-utf8 50),
    actor: principal,
    details: (string-utf8 256)
  }
)

(define-data-var history-nonce uint u0)

(define-read-only (get-asset (asset-id uint))
  (map-get? assets asset-id)
)

(define-read-only (get-asset-owner (asset-id uint))
  (match (get owner (map-get? assets asset-id))
    owner (ok owner)
    (err ERR-ASSET-NOT-FOUND)
  )
)

(define-read-only (get-asset-history-entry (asset-id uint) (entry-id uint))
  (map-get? asset-history { asset-id: asset-id, entry-id: entry-id })
)

(define-read-only (get-next-asset-id)
  (ok (var-get asset-nonce))
)

(define-private (validate-description (desc (string-utf8 256)))
  (if (and (> (len desc) u0) (<= (len desc) u256))
    (ok true)
    (err ERR-INVALID-DESCRIPTION))
)

(define-private (validate-value (val uint))
  (if (> val u0)
    (ok true)
    (err ERR-INVALID-VALUE))
)

(define-private (validate-category (cat (string-utf8 50)))
  (if (or
        (is-eq cat "food")
        (is-eq cat "labor")
        (is-eq cat "tools")
        (is-eq cat "shelter")
        (is-eq cat "transport")
        (is-eq cat "education")
        (is-eq cat "health"))
    (ok true)
    (err ERR-INVALID-CATEGORY))
)

(define-private (validate-location (loc (string-utf8 100)))
  (if (and (> (len loc) u0) (<= (len loc) u100))
    (ok true)
    (err ERR-INVALID-LOCATION))
)

(define-private (validate-status (status (string-utf8 20)))
  (if (or
        (is-eq status "available")
        (is-eq status "in-trade")
        (is-eq status "delivered")
        (is-eq status "disputed"))
    (ok true)
    (err ERR-INVALID-STATUS))
)

(define-private (validate-expiry (exp (optional uint)))
  (match exp
    e (if (>= e block-height) (ok true) (err ERR-INVALID-EXPIRY))
    (ok true))
)

(define-private (add-history (asset-id uint) (action (string-utf8 50)) (details (string-utf8 256)))
  (let ((entry-id (var-get history-nonce)))
    (map-set asset-history
      { asset-id: asset-id, entry-id: entry-id }
      {
        timestamp: block-height,
        action: action,
        actor: tx-sender,
        details: details
      }
    )
    (var-set history-nonce (+ entry-id u1))
    (ok entry-id))
)

(define-public (mint-asset
  (description (string-utf8 256))
  (value uint)
  (category (string-utf8 50))
  (location (string-utf8 100))
  (expiry (optional uint))
  (metadata-uri (optional (string-ascii 256))))
  (let ((asset-id (var-get asset-nonce)))
    (try! (validate-description description))
    (try! (validate-value value))
    (try! (validate-category category))
    (try! (validate-location location))
    (try! (validate-expiry expiry))
    (map-set assets asset-id
      {
        owner: tx-sender,
        description: description,
        value: value,
        category: category,
        location: location,
        status: "available",
        expiry: expiry,
        created-at: block-height,
        metadata-uri: metadata-uri
      }
    )
    (try! (nft-mint? barter-asset asset-id tx-sender))
    (try! (add-history asset-id "minted" "Asset created and tokenized"))
    (var-set asset-nonce (+ asset-id u1))
    (ok asset-id))
)

(define-public (update-asset
  (asset-id uint)
  (description (string-utf8 256))
  (value uint)
  (location (string-utf8 100))
  (expiry (optional uint)))
  (let ((asset (unwrap! (map-get? assets asset-id) (err ERR-ASSET-NOT-FOUND))))
    (asserts! (is-eq (get owner asset) tx-sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get status asset) "available") (err ERR-ASSET-LOCKED))
    (try! (validate-description description))
    (try! (validate-value value))
    (try! (validate-location location))
    (try! (validate-expiry expiry))
    (map-set assets asset-id
      (merge asset
        {
          description: description,
          value: value,
          location: location,
          expiry: expiry
        }
      )
    )
    (try! (add-history asset-id "updated" "Asset details modified"))
    (ok true))
)

(define-public (set-asset-status
  (asset-id uint)
  (new-status (string-utf8 20)))
  (let ((asset (unwrap! (map-get? assets asset-id) (err ERR-ASSET-NOT-FOUND))))
    (asserts! (is-eq (get owner asset) tx-sender) (err ERR-NOT-AUTHORIZED))
    (try! (validate-status new-status))
    (match (get expiry asset)
      exp (asserts! (>= exp block-height) (err ERR-ASSET-EXPIRED))
      true)
    (map-set assets asset-id
      (merge asset { status: new-status })
    )
    (try! (add-history asset-id new-status "Status changed"))
    (ok true))
)

(define-public (transfer-asset
  (asset-id uint)
  (recipient principal))
  (let ((asset (unwrap! (map-get? assets asset-id) (err ERR-ASSET-NOT-FOUND))))
    (asserts! (is-eq (get owner asset) tx-sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (is-eq (get status asset) "in-trade")) (err ERR-ASSET-LOCKED))
    (try! (nft-transfer? barter-asset asset-id tx-sender recipient))
    (map-set assets asset-id
      (merge asset { owner: recipient })
    )
    (try! (add-history asset-id "transferred" "Ownership transferred"))
    (ok true))
)

(define-public (burn-asset (asset-id uint))
  (let ((asset (unwrap! (map-get? assets asset-id) (err ERR-ASSET-NOT-FOUND))))
    (asserts! (is-eq (get owner asset) tx-sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get status asset) "available") (err ERR-ASSET-LOCKED))
    (try! (nft-burn? barter-asset asset-id tx-sender))
    (map-delete assets asset-id)
    (try! (add-history asset-id "burned" "Asset permanently removed"))
    (ok true))
)