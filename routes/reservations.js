var express = require("express");
var router = express.Router();
let mongoose = require("mongoose");

let { checkLogin } = require("../utils/authHandler");

let reservationModel = require("../schemas/reservations");
let cartModel = require("../schemas/carts");
let inventoryModel = require("../schemas/inventories");
let productModel = require("../schemas/products");


// ✅ 1. GET all reservations của user
router.get("/", checkLogin, async (req, res) => {
    let data = await reservationModel.find({
        user: req.userId
    });
    res.send(data);
});


// ✅ 2. GET reservation by id
router.get("/:id", checkLogin, async (req, res) => {
    let data = await reservationModel.findOne({
        _id: req.params.id,
        user: req.userId
    });
    if (!data) return res.status(404).send({ message: "not found" });
    res.send(data);
});


// ✅ 3. POST reserveItems (QUAN TRỌNG - có transaction)
router.post("/reserveItems", checkLogin, async (req, res) => {
    let session = await mongoose.startSession();
    session.startTransaction();

    try {
        let { items } = req.body; // [{product, quantity}]
        let reservationItems = [];
        let total = 0;

        for (let item of items) {
            let product = await productModel.findById(item.product);
            let inventory = await inventoryModel.findOne({ product: item.product });

            if (!product || !inventory) throw new Error("product not found");

            // check stock
            if (inventory.stock - inventory.reserved < item.quantity) {
                throw new Error("not enough stock");
            }

            // update inventory
            inventory.reserved += item.quantity;
            await inventory.save({ session });

            let subtotal = product.price * item.quantity;
            total += subtotal;

            reservationItems.push({
                product: product._id,
                quantity: item.quantity,
                title: product.title,
                price: product.price,
                subtotal: subtotal
            });
        }

        let newReserve = new reservationModel({
            user: req.userId,
            items: reservationItems,
            amount: total,
            expiredIn: new Date(Date.now() + 15 * 60 * 1000) // 15 phút
        });

        await newReserve.save({ session });

        await session.commitTransaction();
        session.endSession();

        res.send(newReserve);

    } catch (err) {
        await session.abortTransaction();
        session.endSession();
        res.status(400).send({ message: err.message });
    }
});


// ✅ 4. POST reserveACart
router.post("/reserveACart", checkLogin, async (req, res) => {
    let cart = await cartModel.findOne({ user: req.userId });

    if (!cart || cart.cartItems.length === 0) {
        return res.status(400).send({ message: "cart empty" });
    }

    req.body.items = cart.cartItems;
    return router.handle(req, res, () => { }, "post", "/reserveItems");
});


// ✅ 5. POST cancelReserve/:id (rollback)
router.post("/cancelReserve/:id", checkLogin, async (req, res) => {
    let session = await mongoose.startSession();
    session.startTransaction();

    try {
        let reserve = await reservationModel.findById(req.params.id);

        if (!reserve) throw new Error("not found");
        if (reserve.status !== "actived") throw new Error("cannot cancel");

        for (let item of reserve.items) {
            let inventory = await inventoryModel.findOne({
                product: item.product
            });

            inventory.reserved -= item.quantity;
            await inventory.save({ session });
        }

        reserve.status = "cancelled";
        await reserve.save({ session });

        await session.commitTransaction();
        session.endSession();

        res.send({ message: "cancel success" });

    } catch (err) {
        await session.abortTransaction();
        session.endSession();
        res.status(400).send({ message: err.message });
    }
});

module.exports = router;