const express = require("express");
const { verifyAuth, requireRole } = require("../middleware/auth");
const { httpError } = require("../utils/httpError");
const {
  hasOwn,
  parseOptionalString,
  parseOptionalUrl,
  parseRequiredString,
} = require("../utils/validate");
const Category = require("../models/Category");
const Listing = require("../models/Listing");
const { isDuplicateKeyError } = require("../models/indexes");

const router = express.Router();

function parseCategoryBody(body, { partial }) {
  const data = {};

  if (!partial || hasOwn(body, "name")) {
    data.name = parseRequiredString(body, "name", { min: 2, max: 80 });
  }
  if (hasOwn(body, "description")) {
    const description = parseOptionalString(body, "description", { max: 500 });
    data.description = description === "" || description === null ? null : description;
  } else if (!partial) {
    data.description = null;
  }
  if (hasOwn(body, "image") && body.image !== null && body.image !== "") {
    data.image = parseOptionalUrl(body.image, "image");
  } else if (hasOwn(body, "image")) {
    data.image = null;
  } else if (!partial) {
    data.image = null;
  }
  if (hasOwn(body, "isActive")) {
    if (typeof body.isActive !== "boolean") {
      throw httpError(400, "isActive must be a boolean.");
    }
    data.isActive = body.isActive;
  }

  return data;
}

async function resolveCategoryOr404(idOrSlug) {
  const category = await Category.findByIdOrSlug(idOrSlug);
  if (!category) throw httpError(404, "Category not found.");
  return category;
}

// GET /api/categories — public list (with approved-listing counts)
router.get("/categories", async (req, res, next) => {
  try {
    const docs = await Category.listWithCounts({ activeOnly: true });
    res.status(200).json({
      success: true,
      data: docs.map((doc) => Category.serializeCategory(doc, doc.listingCount)),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/categories/:id — public details by ObjectId or slug
router.get("/categories/:id", async (req, res, next) => {
  try {
    const category = await resolveCategoryOr404(req.params.id);
    if (category.isActive === false) throw httpError(404, "Category not found.");
    const listingCount = await Listing.collection().countDocuments({
      categoryId: category._id,
      status: "approved",
    });
    res.status(200).json({
      success: true,
      data: Category.serializeCategory(category, listingCount),
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/categories — admin only
router.post("/categories", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const data = parseCategoryBody(req.body ?? {}, { partial: false });

    if (await Category.nameExists(data.name)) {
      throw httpError(409, "A category with this name already exists.");
    }
    data.slug = await Category.uniqueSlug(data.name);

    const category = await Category.create(data);
    res.status(201).json({
      success: true,
      data: Category.serializeCategory(category, 0),
    });
  } catch (error) {
    next(isDuplicateKeyError(error) ? httpError(409, "A category with this name already exists.") : error);
  }
});

// PUT|PATCH /api/categories/:id — admin only
async function updateCategory(req, res, next) {
  try {
    const category = await resolveCategoryOr404(req.params.id);
    const data = parseCategoryBody(req.body ?? {}, { partial: true });

    if (Object.keys(data).length === 0) {
      throw httpError(400, "Provide at least one field to update: name, description, image.");
    }

    if (data.name && data.name !== category.name) {
      if (await Category.nameExists(data.name, String(category._id))) {
        throw httpError(409, "A category with this name already exists.");
      }
      data.slug = await Category.uniqueSlug(data.name, String(category._id));
    }

    const updated = await Category.updateById(String(category._id), data);
    res.status(200).json({
      success: true,
      data: Category.serializeCategory(updated),
    });
  } catch (error) {
    next(isDuplicateKeyError(error) ? httpError(409, "A category with this name already exists.") : error);
  }
}
router.patch("/categories/:id", verifyAuth, requireRole("admin"), updateCategory);
router.put("/categories/:id", verifyAuth, requireRole("admin"), updateCategory);

// DELETE /api/categories/:id — admin only; blocked while listings exist
router.delete("/categories/:id", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const category = await resolveCategoryOr404(req.params.id);
    const listings = await Listing.countByCategory(String(category._id));
    if (listings > 0) {
      throw httpError(
        409,
        `Cannot delete this category because ${listings} listing(s) still exist in it.`
      );
    }
    await Category.deleteById(String(category._id));
    res.status(200).json({
      success: true,
      message: "Category deleted.",
      data: { id: String(category._id) },
    });
  } catch (error) {
    next(error);
  }
});
router.get("/admin/categories", verifyAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const docs = await Category.listWithCounts();
    res.json({ success: true, data: docs.map((d) => Category.serializeCategory(d, d.listingCount)) });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
