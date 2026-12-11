package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.model.Address;
import com.artwithgab.awg_tracking.model.Customer;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.model.PhotoRef;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** A pay-only link completes the order only when staff filled in everything the QR form requires. */
class OnlinePaymentFormCompleteTests {

    private static Order order(DeliveryKind delivery, boolean withName) {
        Customer customer = new Customer();
        customer.setName("Luna Test");
        customer.setPhone("0676 000000");
        customer.setEmail("luna@example.com");
        Order order = new Order();
        order.setCustomer(customer);
        OrderItem item = new OrderItem();
        item.setItemKind(ItemKind.CUSTOM);
        item.setDeliveryKind(delivery);
        item.setWithName(withName);
        PhotoRef photo = new PhotoRef();
        photo.setPhotoId(UUID.randomUUID());
        photo.setName("luna.jpg");
        item.getPhotos().add(photo);
        order.getOrderItems().add(item);
        return order;
    }

    @Test
    void everythingTheFormNeedsMakesItComplete() {
        assertThat(OnlinePaymentService.formComplete(order(DeliveryKind.MARKET, false))).isTrue();
    }

    @Test
    void thePlaceholderNameAMissingPhotoBackNameOrPostAddressDoNot() {
        Order walkIn = order(DeliveryKind.MARKET, false);
        walkIn.getCustomer().setName(Customer.PLACEHOLDER_NAME);
        assertThat(OnlinePaymentService.formComplete(walkIn)).isFalse();

        Order noPhoto = order(DeliveryKind.MARKET, false);
        noPhoto.getOrderItems().getFirst().getPhotos().clear();
        assertThat(OnlinePaymentService.formComplete(noPhoto)).isFalse();

        Order noBackName = order(DeliveryKind.MARKET, true);
        assertThat(OnlinePaymentService.formComplete(noBackName)).isFalse();
        noBackName.getOrderItems().getFirst().setNameInOrnament("LUNA");
        assertThat(OnlinePaymentService.formComplete(noBackName)).isTrue();

        Order post = order(DeliveryKind.POST, false);
        assertThat(OnlinePaymentService.formComplete(post)).isFalse();
        post.setDeliveryAddress(new Address("Hauptplatz 1", null, "Linz", "4020"));
        assertThat(OnlinePaymentService.formComplete(post)).isTrue();

        Order noEmail = order(DeliveryKind.MARKET, false);
        noEmail.getCustomer().setEmail(" ");
        assertThat(OnlinePaymentService.formComplete(noEmail)).isFalse();
    }
}
