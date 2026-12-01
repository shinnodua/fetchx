import { beforeEach, describe, expect, test } from 'bun:test';
import { useCredentialBindingStore } from '../../../../store/security/useCredentialBindingStore';
import type { CollectionItem } from '../../types';
import {
  createCollectionsExportPayload,
  parseCollectionsImportPayload,
} from '../collectionTransfer';
import { parsePostmanCollection } from '../postmanCollectionImport';
import { parseRequestImportContent } from '../requestImport';
import {
  createCollectionsSnapshot,
  getCollectionsDigest,
  parseRepositoryCollection,
  serializeCollectionForRepository,
} from '../workspaceRepositoryFormat';

describe('import/export local binding authority stripping', () => {
  beforeEach(() => {
    useCredentialBindingStore.getState().resetLedger();
  });

  test('strips local binding authority from collection exports and repository snapshots', () => {
    const poisonedCollection = {
      id: 'c-1',
      name: 'Col',
      credentialBindings: [{ slot: 'header:authorization' }],
      requests: [
        {
          id: 'r-1',
          name: 'Req',
          type: 'GET',
          target: 'https://api.example.com',
          credentialBindings: [{ approvedOrigin: 'https://api.example.com' }],
          bindingAuthority: 'user-approved',
          approvedOrigin: 'https://api.example.com',
        },
      ],
    } as unknown as CollectionItem;

    const exported = createCollectionsExportPayload([poisonedCollection]);
    const exportedJson = JSON.stringify(exported);
    expect(exportedJson).not.toContain('credentialBindings');
    expect(exportedJson).not.toContain('bindingAuthority');
    expect(exportedJson).not.toContain('approvedOrigin');

    const snapshot = createCollectionsSnapshot([poisonedCollection]);
    const repoSerialized = serializeCollectionForRepository(poisonedCollection);
    const digest = getCollectionsDigest([poisonedCollection]);
    expect(JSON.stringify(snapshot)).not.toContain('credentialBindings');
    expect(repoSerialized).not.toContain('bindingAuthority');
    expect(digest).not.toContain('approvedOrigin');
  });

  test('grants zero CredentialBindings on import/pull and strips forged authority fields', () => {
    const importedCollections = parseCollectionsImportPayload(
      JSON.stringify({
        collections: [
          {
            id: 'c-imp',
            name: 'Imported',
            requests: [
              {
                id: 'r-imp',
                name: 'Imported Auth',
                type: 'GET',
                target: 'https://api.example.com/me',
                headers: [{ key: 'Authorization', value: 'Bearer {{TOKEN}}' }],
                credentialBindings: [{ slot: 'header:authorization' }],
                approvedOrigin: 'https://api.example.com',
              },
            ],
          },
        ],
      }),
    );

    expect(JSON.stringify(importedCollections)).not.toContain(
      'credentialBindings',
    );
    expect(JSON.stringify(importedCollections)).not.toContain('approvedOrigin');

    const pulled = parseRepositoryCollection(
      JSON.stringify({
        id: 'c-pull',
        name: 'Pulled',
        requests: [
          {
            id: 'r-pull',
            name: 'Pulled Auth',
            type: 'GET',
            target: 'https://api.example.com/me',
            headers: [{ key: 'Authorization', value: 'Bearer {{TOKEN}}' }],
            bindingAuthority: 'user-approved',
          },
        ],
      }),
    );
    expect(JSON.stringify(pulled)).not.toContain('bindingAuthority');

    const importedReq = parseRequestImportContent(
      JSON.stringify({
        name: 'Single Import',
        type: 'POST',
        target: 'https://api.example.com/op',
        credentialBindings: [{ slot: 'body' }],
        approvedOrigin: 'https://api.example.com',
      }),
    );
    expect(JSON.stringify(importedReq)).not.toContain('credentialBindings');
    expect(JSON.stringify(importedReq)).not.toContain('approvedOrigin');

    const postman = parsePostmanCollection({
      info: {
        name: 'PM',
        schema:
          'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      item: [
        {
          name: 'Auth Call',
          request: {
            method: 'GET',
            url: 'https://api.example.com/pm',
            auth: {
              type: 'bearer',
              bearer: [{ key: 'token', value: '{{PM_TOKEN}}' }],
            },
          },
        },
      ],
    });
    expect(postman).toHaveLength(1);
    expect(
      Object.keys(useCredentialBindingStore.getState().bindings),
    ).toHaveLength(0);
  });
});
