import invariant from "invariant";
import { isEmpty, orderBy, sortBy } from "es-toolkit/compat";
import { action, computed, makeObservable, override, runInAction } from "mobx";
import type { Filter } from "@shared/helpers/FilterHelper";
import {
  CollectionPermission,
  type FileOperationFormat,
  SubscriptionType,
} from "@shared/types";
import Collection from "~/models/Collection";
import type { PaginationParams, Properties } from "~/types";
import { client } from "~/utils/ApiClient";
import IndexedStore from "./base/IndexedStore";
import type RootStore from "./RootStore";

export default class CollectionsStore extends IndexedStore<Collection> {
  constructor(rootStore: RootStore) {
    super(rootStore, Collection);
    makeObservable(this);
  }

  /**
   * Returns the currently active collection, or undefined if not in the context of a collection.
   *
   * @returns The active Collection or undefined
   */
  @computed
  get active(): Collection | undefined {
    return this.rootStore.ui.activeCollectionId
      ? this.data.get(this.rootStore.ui.activeCollectionId)
      : undefined;
  }

  /** Active collections, other than the personal collection. */
  @computed
  get allActive() {
    return this.orderedData.filter((c) => c.isActive && !c.isPersonal);
  }

  /**
   * Returns the personal collection of the current user, if it was loaded.
   *
   * @returns The personal Collection or undefined
   */
  @computed
  get personal(): Collection | undefined {
    const userId = this.rootStore.auth.user?.id;
    return userId
      ? this.orderedData.find((c) => c.ownerId === userId)
      : undefined;
  }

  @override
  get orderedData(): Collection[] {
    return super.orderedData.filter((collection) => {
      if (collection.deletedAt) {
        return false;
      }

      const can = this.rootStore.policies.abilities(collection.id);
      return isEmpty(can) || can.readDocument;
    });
  }

  /**
   * Returns all collections that are require explicit permission to access.
   */
  @computed
  get private(): Collection[] {
    return this.all.filter((collection) => collection.isPrivate);
  }

  /**
   * Returns all collections that are accessible by default.
   */
  @computed
  get nonPrivate(): Collection[] {
    return this.all.filter(
      (collection) => collection.isActive && !collection.isPrivate
    );
  }

  /**
   * Returns all non-deleted collections that are accessible to the current user.
   */
  @computed
  get all(): Collection[] {
    return sortBy(
      Array.from(this.data.values()).filter(
        (collection) => !collection.deletedAt
      ),
      (collection) => collection.displayName
    );
  }

  @action
  import = async (
    attachmentId: string,
    options: { format?: string; permission?: CollectionPermission | null }
  ) => {
    await client.post("/collections.import", {
      attachmentId,
      ...options,
    });
  };

  @action
  duplicate = async (
    collection: Collection,
    options?: {
      name?: string;
    }
  ): Promise<Collection> => {
    const res = await client.post("/collections.duplicate", {
      id: collection.id,
      ...options,
    });
    invariant(res?.data, "Data should be available");

    this.addPolicies(res.policies);
    return this.add(res.data);
  };

  @action
  move = async (collectionId: string, index: string) => {
    const res = await client.post("/collections.move", {
      id: collectionId,
      index,
    });
    invariant(res?.success, "Collection could not be moved");
    const collection = this.get(collectionId);

    if (collection) {
      collection.updateIndex(res.data.index);
    }
  };

  @action
  archive = async (collection: Collection) => {
    const res = await client.post("/collections.archive", {
      id: collection.id,
    });
    runInAction(() => {
      invariant(res?.data, "Data should be available");
      this.add(res.data);
      this.addPolicies(res.policies);
    });
  };

  @action
  restore = async (collection: Collection) => {
    const previousDeletedAt = collection.deletedAt;
    const previousArchivedAt = collection.archivedAt;
    const res = await client.post("/collections.restore", {
      id: collection.id,
    });
    let restored: Collection;
    runInAction(() => {
      invariant(res?.data, "Data should be available");
      restored = this.add(res.data);
      this.addPolicies(res.policies);

      if (previousDeletedAt) {
        this.rootStore.documents.orderedData
          .filter(
            (doc) =>
              doc.collectionId === collection.id &&
              doc.deletedAt === previousDeletedAt
          )
          .forEach((doc) => {
            doc.deletedAt = undefined;
            doc.deletedBy = undefined;
            this.rootStore.policies.remove(doc.id);
          });
      }

      if (previousArchivedAt) {
        this.rootStore.documents
          .archivedInCollection(collection.id, {
            archivedAt: previousArchivedAt,
          })
          .forEach((doc) => {
            doc.archivedAt = null;
            this.rootStore.policies.remove(doc.id);
          });
      }
    });

    await restored!.fetchDocuments({ force: true });
    if (previousDeletedAt) {
      await this.rootStore.documents.fetchRecentlyUpdated();
    }
  };

  async update(params: Properties<Collection>): Promise<Collection> {
    const result = await super.update(params);

    // If we're changing sharing permissions on the collection then we need to
    // remove all locally cached policies for documents in the collection as they
    // are now invalid
    if (params.sharing !== undefined) {
      this.rootStore.documents.inCollection(result.id).forEach((document) => {
        this.rootStore.policies.remove(document.id);
      });
    }

    return result;
  }

  fetchNamedPage = async (
    request = "list",
    options: (PaginationParams & { filters?: Filter[] }) | undefined
  ): Promise<Collection[]> =>
    this.fetchPaginated(`/collections.${request}`, options);

  @action
  fetchArchived = async (options?: PaginationParams): Promise<Collection[]> =>
    this.fetchNamedPage("list", {
      ...options,
      filters: [{ field: "archivedAt", operator: "isNotNull" }],
    });

  /**
   * Fetches soft-deleted collections for display and restoration in Trash.
   *
   * @param options optional pagination parameters.
   * @returns a promise resolving to the fetched deleted collections.
   */
  @action
  fetchDeleted = async (options?: PaginationParams): Promise<Collection[]> =>
    this.fetchNamedPage("list", {
      ...options,
      filters: [{ field: "deletedAt", operator: "isNotNull" }],
    });

  get(id: string = ""): Collection | undefined {
    return this.getByIdOrUrlId(id);
  }

  @computed
  get archived(): Collection[] {
    return orderBy(this.orderedData, "archivedAt", "desc").filter(
      (c) => c.isArchived && !c.isDeleted
    );
  }

  /**
   * Soft-deleted collections ordered most recently deleted first.
   *
   * @returns list of deleted collections.
   */
  @computed
  get deleted(): Collection[] {
    return orderBy(
      Array.from(this.data.values()).filter((c) => c.isDeleted),
      "deletedAt",
      "desc"
    );
  }

  @computed
  get publicCollections() {
    return this.orderedData.filter(
      (collection) =>
        collection.permission &&
        Object.values(CollectionPermission).includes(collection.permission)
    );
  }

  star = async (collection: Collection, index?: string) => {
    await this.rootStore.stars.create({
      collectionId: collection.id,
      index,
    });
  };

  unstar = async (collection: Collection) => {
    const star = this.rootStore.stars.orderedData.find(
      (s) => s.collectionId === collection.id
    );
    await star?.delete();
  };

  subscribe = (collection: Collection) =>
    this.rootStore.subscriptions.create({
      collectionId: collection.id,
      event: SubscriptionType.Document,
    });

  unsubscribe = (collection: Collection) => {
    const subscription = this.rootStore.subscriptions.getByCollectionId(
      collection.id
    );

    return subscription?.delete();
  };

  @computed
  get navigationNodes() {
    return this.orderedData.map((collection) => collection.asNavigationNode);
  }

  async delete(collection: Collection) {
    this.isSaving = true;

    try {
      const res = await client.post("/collections.delete", {
        id: collection.id,
      });

      runInAction(() => {
        const deletedAt =
          (res?.data?.deletedAt as string | undefined) ??
          new Date().toISOString();
        const user = this.rootStore.auth.user ?? undefined;
        const docsInCollection = this.rootStore.documents.inCollection(
          collection.id
        );

        docsInCollection.forEach((doc) => {
          if (!doc.publishedAt) {
            doc.collectionId = null;
          } else {
            doc.deletedAt = deletedAt;
            doc.deletedBy = user;
          }
          this.rootStore.policies.remove(doc.id);
        });

        this.remove(collection.id);

        if (res?.data) {
          this.add(res.data);
        }
        if (res?.policies) {
          this.addPolicies(res.policies);
        }
      });
    } finally {
      this.isSaving = false;
    }

    await this.rootStore.documents.fetchRecentlyUpdated();
    await this.rootStore.documents.fetchRecentlyViewed();
  }

  export = (options: {
    format: FileOperationFormat;
    includeAttachments: boolean;
    includePrivate: boolean;
  }) => client.post("/collections.export_all", options);
}
