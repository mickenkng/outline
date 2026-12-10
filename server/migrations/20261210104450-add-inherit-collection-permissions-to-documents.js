"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("documents", "inheritCollectionPermissions", {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    });

    // Supports quickly finding restricted documents within a collection when
    // filtering navigation trees for a viewer.
    await queryInterface.sequelize.query(
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "documents_collection_id_restricted" ON "documents" ("collectionId") WHERE "inheritCollectionPermissions" = false AND "deletedAt" IS NULL;'
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      'DROP INDEX CONCURRENTLY IF EXISTS "documents_collection_id_restricted";'
    );
    await queryInterface.removeColumn("documents", "inheritCollectionPermissions");
  },
};
