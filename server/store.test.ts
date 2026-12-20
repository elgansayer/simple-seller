import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelQueuedOperationsForItem,
  claimOrGetPublicationOperation,
  decryptSecret,
  encryptSecret,
  updatePublicationOperation,
} from './store.ts';
import { consumeEbayOAuthState, createEbayOAuthState } from './oauthHelpers.ts';

test('token encryption round-trips securely with unique IVs', () => {
  const enc1 = encryptSecret('secret-ebay-token-123');
  const enc2 = encryptSecret('secret-ebay-token-123');
  assert.notEqual(enc1.iv, enc2.iv);
  assert.notEqual(enc1.ciphertext, 'secret-ebay-token-123');
  assert.equal(decryptSecret(enc1), 'secret-ebay-token-123');
  assert.equal(decryptSecret(enc2), 'secret-ebay-token-123');
});

test('OAuth state is single-use and bound to browser nonce cookie', () => {
  const { state, nonce } = createEbayOAuthState('user_abc');
  // Wrong nonce rejected and consumes state
  const bad = consumeEbayOAuthState(state, 'wrong-nonce');
  assert.equal(bad.valid, false);
  // Replay rejected
  const replay = consumeEbayOAuthState(state, nonce);
  assert.equal(replay.valid, false);

  const fresh = createEbayOAuthState('user_xyz');
  const ok = consumeEbayOAuthState(fresh.state, fresh.nonce);
  assert.equal(ok.valid, true);
  assert.equal(ok.uid, 'user_xyz');
  const secondUse = consumeEbayOAuthState(fresh.state, fresh.nonce);
  assert.equal(secondUse.valid, false);
});

test('durable publication operation enforces idempotency even when draft revision changes', () => {
  const itemId = `test_item_${Date.now()}`;
  const first = claimOrGetPublicationOperation({
    uid: 'user_test_idemp',
    itemId,
    marketplace: 'ebay',
    accountIdentity: 'seller_uk_test',
    reviewedRevisionHash: 'hash_v1',
  });
  assert.equal(first.alreadyActiveOrDone, false);

  // Double-click or second tab or edited revision must reuse active operation, never duplicate
  const second = claimOrGetPublicationOperation({
    uid: 'user_test_idemp',
    itemId,
    marketplace: 'ebay',
    accountIdentity: 'seller_uk_test',
    reviewedRevisionHash: 'hash_v2',
  });
  assert.equal(second.alreadyActiveOrDone, true);
  assert.equal(second.operation.operationId, first.operation.operationId);
  assert.equal(second.operation.ebayUuid, first.operation.ebayUuid);

  // Marking sold cancels queued operations
  const cancelled = cancelQueuedOperationsForItem('user_test_idemp', itemId);
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].status, 'cancelled');

  // After cancellation, update status sanity check
  const failed = updatePublicationOperation(first.operation.operationId, { status: 'failed' });
  assert.equal(failed?.status, 'failed');
});

test('eBay Marketplace Account Deletion challenge response matches official SHA-256 spec', async () => {
  const { computeEbayChallengeResponse, parseEbaySignatureHeader } = await import(
    './ebayAccountDeletion.ts'
  );
  const { default: crypto } = await import('node:crypto');
  const challengeCode = '71745723-d031-455c-bfa5-f90d11b4f20a';
  const verificationToken = 'my_verification_token_32_characters_ok';
  const endpoint = 'https://example.com/api/ebay/account-deletion';
  const hash = computeEbayChallengeResponse(challengeCode, verificationToken, endpoint);
  const expected = crypto
    .createHash('sha256')
    .update(`${challengeCode}${verificationToken}${endpoint}`, 'utf8')
    .digest('hex');
  assert.equal(hash, expected);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(
    hash,
    computeEbayChallengeResponse(verificationToken, challengeCode, endpoint),
  );

  const validHeader = Buffer.from(
    JSON.stringify({ kid: 'abcd1234-ef56-7890', signature: 'MEUCIQDummySig==' }),
    'utf8',
  ).toString('base64');
  const parsed = parseEbaySignatureHeader(validHeader);
  assert.equal(parsed?.kid, 'abcd1234-ef56-7890');
  assert.equal(parsed?.signature, 'MEUCIQDummySig==');

  // Rejects invalid kid characters (blocks path traversal in public key URL)
  const badHeader = Buffer.from(
    JSON.stringify({ kid: '../evil/key', signature: 'MEUCIQDummySig==' }),
    'utf8',
  ).toString('base64');
  assert.equal(parseEbaySignatureHeader(badHeader), null);
});

test('eBay config accepts portal names (EBAY_APP_ID, EBAY_CERT_ID, EBAY_RUNAME) and auto-detects production', async () => {
  const { getEbayEnvironment, isEbayConfigured } = await import('./marketplaces/adapters.ts');
  const prev = {
    EBAY_APP_ID: process.env['EBAY_APP_ID'],
    EBAY_CERT_ID: process.env['EBAY_CERT_ID'],
    EBAY_RUNAME: process.env['EBAY_RUNAME'],
    EBAY_ENVIRONMENT: process.env['EBAY_ENVIRONMENT'],
  };
  try {
    delete process.env['EBAY_ENVIRONMENT'];
    process.env['EBAY_APP_ID'] = 'Example-app-PRD-12345';
    process.env['EBAY_CERT_ID'] = 'PRD-secret-12345';
    process.env['EBAY_RUNAME'] = 'Example-Runame-123';
    assert.equal(getEbayEnvironment(), 'production');
    assert.equal(isEbayConfigured(), true);

    process.env['EBAY_APP_ID'] = 'Example-app-SBX-12345';
    assert.equal(getEbayEnvironment(), 'sandbox');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('buildUploadSiteHostedPicturesMultipart constructs valid eBay EPS multipart payload', async () => {
  const { buildUploadSiteHostedPicturesMultipart } = await import('./marketplaces/adapters.ts');
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const { boundary, body } = buildUploadSiteHostedPicturesMultipart(
    fakeJpeg,
    'teapot front.jpg',
    'image/jpeg',
  );
  const text = body.toString('latin1');
  assert.ok(boundary.startsWith('MIME_boundary_'));
  assert.ok(text.includes(`--${boundary}\r\nContent-Disposition: form-data; name="XML Payload"`));
  assert.ok(text.includes('<UploadSiteHostedPicturesRequest'));
  assert.ok(text.includes('<PictureName>teapot_front</PictureName>'));
  assert.ok(text.includes('Content-Disposition: form-data; name="image"; filename="teapot_front.jpg"'));
  assert.ok(text.includes('Content-Type: image/jpeg'));
  assert.ok(text.endsWith(`\r\n--${boundary}--\r\n`));
  // XML Payload must appear before binary image part
  assert.ok(text.indexOf('name="XML Payload"') < text.indexOf('name="image"'));
});

test('pickRequiredItemSpecifics fills required eBay UK aspects from item details', async () => {
  const { pickRequiredItemSpecifics } = await import('./marketplaces/adapters.ts');
  const specifics = pickRequiredItemSpecifics(
    [
      {
        localizedAspectName: 'Brand',
        aspectConstraint: { aspectRequired: true, aspectMode: 'FREE_TEXT' },
        aspectValues: [{ localizedValue: 'Sony' }, { localizedValue: 'Unbranded' }],
      },
      {
        localizedAspectName: 'Colour',
        aspectConstraint: { aspectRequired: true, aspectMode: 'SELECTION_ONLY' },
        aspectValues: [{ localizedValue: 'Black' }, { localizedValue: 'White' }],
      },
      {
        localizedAspectName: 'Optional Field',
        aspectConstraint: { aspectRequired: false, aspectMode: 'FREE_TEXT' },
      },
    ],
    {
      title: 'Sony WH-1000XM4 Wireless Headphones Black',
      description: 'Great sound, very clean.',
      category: 'Audio > Headphones',
    },
  );
  assert.deepEqual(specifics, [
    { name: 'Brand', value: 'Sony' },
    { name: 'Colour', value: 'Black' },
  ]);
});

test('UK postcode helpers reject partial postcodes and extract full UK postcode from eBay GetUser XML', async () => {
  const { isFullUkPostcode, normalizeUkPostcode, extractEbayUserAddress } = await import(
    './marketplaces/adapters.ts'
  );
  assert.equal(isFullUkPostcode('IP28'), false);
  assert.equal(isFullUkPostcode('BA1'), false);
  assert.equal(isFullUkPostcode('ip286hx'), true);
  assert.equal(normalizeUkPostcode('ip286hx'), 'IP28 6HX');
  assert.equal(normalizeUkPostcode('sw1a 1aa'), 'SW1A 1AA');

  const xml = `
    <GetUserResponse>
      <User>
        <UserID>uk_seller_123</UserID>
        <RegistrationAddress>
          <CityName>Bury St Edmunds</CityName>
          <PostalCode>ip286hx</PostalCode>
          <Country>GB</Country>
        </RegistrationAddress>
      </User>
    </GetUserResponse>
  `;
  const addr = extractEbayUserAddress(xml);
  assert.deepEqual(addr, { postalCode: 'IP28 6HX', cityName: 'Bury St Edmunds' });
});

test('sanitizeEbayHtml strips scripts and event handlers while preserving readable eBay formatting', async () => {
  const { sanitizeEbayHtml, htmlToPlainText } = await import('../src/domain/htmlSanitizer.ts');
  const dirty =
    '<div onclick="alert(1)"><h3 style="color:red">Vintage Kettle</h3><script>evil()</script><ul><li><strong>Brand:</strong> Dualit</li><li>Clean &amp; tested</li></ul></div>';
  const clean = sanitizeEbayHtml(dirty);
  assert.equal(clean.includes('script'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('style='), false);
  assert.ok(clean.includes('<h3>Vintage Kettle</h3>'));
  assert.ok(clean.includes('<li><strong>Brand:</strong> Dualit</li>'));

  const plain = htmlToPlainText(clean);
  assert.ok(plain.includes('Vintage Kettle'));
  assert.ok(plain.includes('• Brand: Dualit'));
  assert.ok(plain.includes('• Clean & tested'));
});

test('getLatestPublicationOperationForItem returns succeeded eBay operation over earlier failed attempt', async () => {
  const {
    claimOrGetPublicationOperation,
    updatePublicationOperation,
    getLatestPublicationOperationForItem,
  } = await import('./store.ts');
  const uid = `test_uid_${Date.now()}`;
  const itemId = `test_item_${Date.now()}`;

  const first = claimOrGetPublicationOperation({
    uid,
    itemId,
    marketplace: 'ebay',
    accountIdentity: 'seller_test',
    reviewedRevisionHash: 'h1',
  });
  updatePublicationOperation(first.operation.operationId, {
    status: 'failed',
    lastError: 'Temporary error',
  });

  const second = claimOrGetPublicationOperation({
    uid,
    itemId,
    marketplace: 'ebay',
    accountIdentity: 'seller_test',
    reviewedRevisionHash: 'h1',
  });
  updatePublicationOperation(second.operation.operationId, {
    status: 'succeeded',
    externalListingId: '123456789012',
    listingUrl: 'https://www.ebay.co.uk/itm/123456789012',
    lastError: '',
  });

  const latest = getLatestPublicationOperationForItem(uid, itemId, 'ebay');
  assert.equal(latest?.status, 'succeeded');
  assert.equal(latest?.externalListingId, '123456789012');
});

test('chooseEbayConditionIdForCategory picks valid Book, Electronics, and Disabled condition IDs', async () => {
  const { parseEbayCategoryConditions, chooseEbayConditionIdForCategory } = await import(
    './marketplaces/adapters.ts'
  );

  const booksXml = `
    <GetCategoryFeaturesResponse>
      <Category>
        <CategoryID>261186</CategoryID>
        <ConditionEnabled>Required</ConditionEnabled>
        <ConditionValues>
          <Condition><ID>1000</ID><DisplayName>Brand New</DisplayName></Condition>
          <Condition><ID>2750</ID><DisplayName>Like New</DisplayName></Condition>
          <Condition><ID>4000</ID><DisplayName>Very Good</DisplayName></Condition>
          <Condition><ID>5000</ID><DisplayName>Good</DisplayName></Condition>
          <Condition><ID>6000</ID><DisplayName>Acceptable</DisplayName></Condition>
        </ConditionValues>
      </Category>
    </GetCategoryFeaturesResponse>
  `;
  const parsedBooks = parseEbayCategoryConditions(booksXml);
  assert.equal(parsedBooks.conditionEnabled, 'Required');
  assert.equal(chooseEbayConditionIdForCategory('very_good', parsedBooks, '3000'), '4000');
  assert.equal(chooseEbayConditionIdForCategory('good', parsedBooks, '3000'), '5000');
  assert.equal(chooseEbayConditionIdForCategory('satisfactory', parsedBooks, '3000'), '6000');
  assert.equal(chooseEbayConditionIdForCategory('new_without_tags', parsedBooks, '1500'), '2750');

  const electronicsXml = `
    <GetCategoryFeaturesResponse>
      <Category>
        <ConditionEnabled>Required</ConditionEnabled>
        <ConditionValues>
          <Condition><ID>1000</ID><DisplayName>New</DisplayName></Condition>
          <Condition><ID>1500</ID><DisplayName>Open box</DisplayName></Condition>
          <Condition><ID>3000</ID><DisplayName>Used</DisplayName></Condition>
          <Condition><ID>7000</ID><DisplayName>For parts or not working</DisplayName></Condition>
        </ConditionValues>
      </Category>
    </GetCategoryFeaturesResponse>
  `;
  const parsedElectronics = parseEbayCategoryConditions(electronicsXml);
  assert.equal(chooseEbayConditionIdForCategory('very_good', parsedElectronics, '3000'), '3000');
  assert.equal(chooseEbayConditionIdForCategory('for_parts', parsedElectronics, '7000'), '7000');

  const disabledXml = `
    <GetCategoryFeaturesResponse>
      <Category><ConditionEnabled>Disabled</ConditionEnabled></Category>
    </GetCategoryFeaturesResponse>
  `;
  assert.equal(
    chooseEbayConditionIdForCategory('good', parseEbayCategoryConditions(disabledXml), '3000'),
    null,
  );
});

test('server jobRunner detects transient network/API errors and merges proposal fields cleanly', async () => {
  const { isTransientServerError, mergeProposalIntoItem } = await import('./jobRunner.ts');

  assert.equal(isTransientServerError(new Error('fetch failed')), true);
  assert.equal(isTransientServerError({ status: 503 }), true);
  assert.equal(isTransientServerError(new Error('Invalid category ID')), false);

  const merged = mergeProposalIntoItem(
    {
      id: 'item_srv_1',
      ownerId: 'u1',
      status: 'draft',
      title: '',
      description: '',
      condition: 'unset',
      knownDefects: '',
      priceGbp: 0,
      priceConfirmed: false,
      conditionConfirmed: false,
      category: '',
      ebayCategoryId: '11700',
      quantity: 1,
      sellerNotes: '',
      itemOnlyInstructions: '',
      instructionVersionUsed: 1,
      postageType: 'both',
      postageCostGbp: 3.49,
      postageService: 'Royal Mail Tracked 48',
      locationTown: '',
      postcodeArea: '',
      returnsAccepted: true,
      smokeFreeHome: 'unset',
      petFreeHome: 'unset',
      photos: [],
      observedFacts: [],
      uncertainSuggestions: [],
      missingQuestions: [],
      selectedMarketplaces: ['ebay'],
      reviewedRevisionId: '',
      materialRevisionHash: '',
      reviewedHash: '',
      soldAt: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      proposedTitle: 'IELLO King of Tokyo Board Game Complete',
      proposedDescription: 'Complete box in great condition.',
      suggestedCategory: 'Toys & Games > Board Games',
      suggestedEbayCategoryId: '180349',
      observedFacts: ['Complete box'],
      uncertainSuggestions: [],
      missingQuestions: [],
      detectedLabelText: ['IELLO'],
      suggestedDefectsNote: 'Light corner wear',
      suggestedCondition: 'very_good',
      suggestedPostageType: 'both',
      suggestedPostageCostGbp: 4.29,
      suggestedPostageService: 'Royal Mail Tracked 48',
      vintedSummary: 'King of Tokyo board game',
      pricingGuidance: {
        buyItNowQuickSale: '18 UKP',
        buyItNowMarketAverage: '22 UKP',
        buyItNowTopEnd: '26 UKP',
        suggestedQuickSaleGbp: 18,
        suggestedMarketAverageGbp: 22,
        suggestedTopEndGbp: 26,
        ebayAuctionStart: '10 UKP',
        ebayAuctionExpected: '20 UKP',
        vintedPrice: '18 UKP',
        facebookMarketplacePrice: '18 UKP',
        gumtreePrice: '18 UKP',
        marketSummary: 'Average £22',
        sources: [],
      },
      modelUsed: 'gemini',
      generatedAt: '2026-12-20T07:00:00.000Z',
    },
    2,
  );

  assert.equal(merged.title, 'IELLO King of Tokyo Board Game Complete');
  assert.equal(merged.condition, 'very_good');
  assert.equal(merged.conditionConfirmed, true);
  assert.equal(merged.priceGbp, 22);
  assert.equal(merged.priceConfirmed, true);
  assert.equal(merged.postageCostGbp, 4.29);
});

test('deleteAllServerDataForUser removes all server data for one profile while preserving other profiles', async () => {
  const {
    claimOrGetPublicationOperation,
    deleteAllServerDataForUser,
    encryptSecret,
    getEbayConnection,
    getPublicationOperation,
    readPrivatePhoto,
    saveEbayConnection,
    savePrivatePhoto,
  } = await import('./store.ts');

  const suffix = String(Date.now());
  const uidA = `uid_delete_a_${suffix}`;
  const uidB = `uid_delete_b_${suffix}`;

  saveEbayConnection({
    uid: uidA,
    environment: 'production',
    accountIdentity: 'seller_a',
    connectedAt: new Date().toISOString(),
    accessTokenExpiresAt: Date.now() + 60_000,
    refreshTokenExpiresAt: Date.now() + 600_000,
    needsReconnect: false,
    accessTokenEnc: encryptSecret('tok_a'),
    refreshTokenEnc: encryptSecret('ref_a'),
  });
  saveEbayConnection({
    uid: uidB,
    environment: 'production',
    accountIdentity: 'seller_b',
    connectedAt: new Date().toISOString(),
    accessTokenExpiresAt: Date.now() + 60_000,
    refreshTokenExpiresAt: Date.now() + 600_000,
    needsReconnect: false,
    accessTokenEnc: encryptSecret('tok_b'),
    refreshTokenEnc: encryptSecret('ref_b'),
  });

  const opA = claimOrGetPublicationOperation({
    uid: uidA,
    itemId: `item_a_${suffix}`,
    marketplace: 'ebay',
    accountIdentity: 'seller_a',
    reviewedRevisionHash: 'ha',
  });
  const opB = claimOrGetPublicationOperation({
    uid: uidB,
    itemId: `item_b_${suffix}`,
    marketplace: 'ebay',
    accountIdentity: 'seller_b',
    reviewedRevisionHash: 'hb',
  });

  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const photoA = savePrivatePhoto({
    uid: uidA,
    buffer: fakeJpeg,
    mimeType: 'image/jpeg',
    width: 100,
    height: 100,
  });
  const photoB = savePrivatePhoto({
    uid: uidB,
    buffer: fakeJpeg,
    mimeType: 'image/jpeg',
    width: 100,
    height: 100,
  });

  const summary = deleteAllServerDataForUser(uidA);
  assert.equal(summary.disconnectedEbay, true);
  assert.equal(summary.deletedOperations, 1);
  assert.equal(summary.deletedPhotos, 1);

  assert.equal(getEbayConnection(uidA), null);
  assert.equal(getPublicationOperation(uidA, opA.operation.operationId), null);
  assert.equal(readPrivatePhoto(uidA, photoA.id), null);

  assert.equal(getEbayConnection(uidB)?.accountIdentity, 'seller_b');
  assert.equal(getPublicationOperation(uidB, opB.operation.operationId)?.uid, uidB);
  assert.ok(readPrivatePhoto(uidB, photoB.id));

  deleteAllServerDataForUser(uidB);
});





